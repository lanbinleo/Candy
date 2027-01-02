use crate::{
    backend::{normalize, Backend},
    tray,
};
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    fs,
    path::{Path, PathBuf},
    rc::Rc,
};
use webkit2gtk::{
    AutomationSessionExt, JavascriptResult, NavigationPolicyDecisionExt, PolicyDecisionExt,
    SecurityManagerExt, SettingsExt, URIRequestExt, URISchemeRequestExt, UserContentInjectedFrames,
    UserContentManagerExt, UserScript, UserScriptInjectionTime, WebContext, WebContextExt, WebView,
    WebViewExt,
};

pub const SETUP: &str = "candy://app/setup";
fn assets(ctx: &WebContext, root: PathBuf) {
    let security = ctx.security_manager().unwrap();
    security.register_uri_scheme_as_secure("candy");
    security.register_uri_scheme_as_cors_enabled("candy");
    ctx.register_uri_scheme("candy", move |request| {
        let path = request.path().unwrap_or_default();
        let resource = match path.as_str() {
            "/setup" => Some((
                include_bytes!("../setup.html").to_vec(),
                "text/html; charset=utf-8",
            )),
            "/capture" => fs::read(root.join("index.html"))
                .ok()
                .map(|b| (b, "text/html; charset=utf-8")),
            name => {
                let relative = Path::new(name.trim_start_matches('/'));
                let mime = match relative.extension().and_then(|s| s.to_str()) {
                    Some("js") => Some("application/javascript"),
                    Some("css") => Some("text/css"),
                    Some("svg") => Some("image/svg+xml"),
                    Some("png") => Some("image/png"),
                    Some("json" | "webmanifest") => Some("application/json"),
                    Some("woff2") => Some("font/woff2"),
                    _ => None,
                };
                mime.and_then(|kind| {
                    let file = root.join(relative).canonicalize().ok()?;
                    if !file.starts_with(&root) {
                        return None;
                    }
                    fs::read(file).ok().map(|bytes| (bytes, kind))
                })
            }
        };
        if let Some((data, kind)) = resource {
            let len = data.len() as i64;
            let bytes = glib::Bytes::from_owned(data);
            request.finish(&gio::MemoryInputStream::from_bytes(&bytes), len, Some(kind));
        } else {
            request.finish_error(&mut glib::Error::new(
                gio::IOErrorEnum::NotFound,
                "Unknown resource",
            ));
        }
    });
}

fn eval(view: &WebView, script: &str) {
    view.evaluate_javascript(script, None, None, None::<&gio::Cancellable>, |_| {});
}

// Hidden WebKit views can miss a change in the desktop's appearance. Read the
// portal asynchronously on first load and listen for changes without polling.
fn follow_appearance(view: &WebView) {
    const SERVICE: &str = "org.freedesktop.portal.Desktop";
    const PATH: &str = "/org/freedesktop/portal/desktop";
    const SETTINGS: &str = "org.freedesktop.portal.Settings";
    const APPEARANCE: &str = "org.freedesktop.appearance";
    let weak = view.downgrade();
    gio::bus_get(
        gio::BusType::Session,
        None::<&gio::Cancellable>,
        move |result| {
            let (Ok(bus), Some(view)) = (result, weak.upgrade()) else {
                return;
            };
            let apply = move |value: glib::Variant| {
                let Some(view) = weak.upgrade() else { return };
                // 0 means no preference. Let WebKit decide in that case.
                let dark = match value.get::<u32>() {
                    Some(1) => "true",
                    Some(2) => "false",
                    _ => "null",
                };
                let update = format!(
                    "window.__candySystemDark={dark};window.dispatchEvent(new Event('candy-system-theme'))"
                );
                eval(&view, &update);
            };
            let update = apply.clone();
            let subscription = bus.signal_subscribe(
                Some(SERVICE),
                Some(SETTINGS),
                Some("SettingChanged"),
                Some(PATH),
                Some(APPEARANCE),
                gio::DBusSignalFlags::NONE,
                move |_, _, _, _, _, args| {
                    if let Some((_, key, value)) = args.get::<(String, String, glib::Variant)>() {
                        if key == "color-scheme" {
                            update(value);
                        }
                    }
                },
            );
            let connection = bus.clone();
            let subscription = std::cell::Cell::new(Some(subscription));
            view.connect_destroy(move |_| {
                if let Some(id) = subscription.take() {
                    connection.signal_unsubscribe(id);
                }
            });
            let read = move || {
                let apply = apply.clone();
                bus.call(
                    Some(SERVICE),
                    PATH,
                    SETTINGS,
                    "ReadOne",
                    Some(&(APPEARANCE, "color-scheme").to_variant()),
                    None,
                    gio::DBusCallFlags::NONE,
                    1500,
                    None::<&gio::Cancellable>,
                    move |reply| {
                        if let Some((value,)) = reply.ok().and_then(|v| v.get::<(glib::Variant,)>())
                        {
                            apply(value);
                        }
                    },
                );
            };
            read();
            view.connect_load_changed(move |_, event| {
                if event == webkit2gtk::LoadEvent::Finished {
                    read();
                }
            });
        },
    );
}

pub fn hide(window: &gtk::Window, view: &WebView) {
    if window.is_visible() {
        window.hide();
        eval(view, "window.dispatchEvent(new CustomEvent('candy-hide'))");
    }
}

pub fn show(window: &gtk::Window, view: &WebView, settings: bool) {
    window.show_all();
    window.present();
    view.grab_focus();
    eval(
        view,
        &format!("window.dispatchEvent(new CustomEvent('candy-show',{{detail:{settings}}}))"),
    );
}

struct State {
    backend: Option<Backend>,
    root: PathBuf,
    auto: bool,
    tray: Option<tray::Handle>,
}
impl State {
    fn origin(&self) -> &str {
        self.backend.as_ref().map_or("", |b| &b.origin)
    }
    fn desktop_page(&self) -> &str {
        self.backend.as_ref().map_or(SETUP, |b| &b.page)
    }
    fn navigate(&self, view: &WebView, setup: bool) {
        let manager = view.user_content_manager().unwrap();
        manager.remove_all_scripts();
        let init = format!(
            "window.__candyOrigin={}; window.__candyAuto={};\n{}",
            json!(self.origin()),
            self.auto,
            include_str!("bridge.js")
        );
        manager.add_script(&UserScript::new(
            &init,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        ));
        view.load_uri(if setup { SETUP } else { self.desktop_page() });
    }
    fn message(&mut self, view: &WebView, window: &gtk::Window, result: &JavascriptResult) {
        let Some(value) = result.js_value() else {
            return;
        };
        let Ok(data) = serde_json::from_str::<Value>(&value.to_str()) else {
            return;
        };
        let Some(uri) = view.uri() else { return };
        let cmd = data["kind"].as_str().unwrap_or("");
        if uri != SETUP && uri != self.desktop_page() {
            return;
        }
        if cmd == "hide" {
            hide(window, view);
            return;
        }
        if uri == SETUP {
            if cmd != "connect" {
                return;
            }
            let Some(origin) = data["address"].as_str().and_then(normalize) else {
                eval(view,"document.querySelector('small').textContent='请输入 HTTPS 站点根地址，本机可用 HTTP'");
                return;
            };
            if fs::write(self.root.join("origin"), &origin).is_err() {
                eval(
                    view,
                    "document.querySelector('small').textContent='无法保存服务器地址'",
                );
                return;
            }
            self.backend = Some(Backend::new(origin, &self.root));
            self.navigate(view, false);
            return;
        }
        let Some(backend) = &self.backend else { return };
        match cmd {
            "configure" => self.navigate(view, true),
            "request" => {
                let Some(id) = data["id"].as_u64() else {
                    return;
                };
                let weak = view.downgrade();
                backend.request(&data, move |status, body| {
                    if let Some(web) = weak.upgrade() {
                        if web.uri().as_deref() == Some(uri.as_str()) {
                            eval(
                                &web,
                                &format!("window.__candyReply?.({id},{status},{})", json!(body)),
                            );
                        }
                    }
                });
            }
            "open" => {
                if let Some(task) = data["task"].as_str().filter(|s| {
                    !s.is_empty()
                        && s.len() <= 64
                        && s.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
                }) {
                    let target = format!("{}/task/{task}", backend.origin);
                    let _ = gio::AppInfo::launch_default_for_uri(
                        &target,
                        None::<&gio::AppLaunchContext>,
                    );
                }
            }
            "tray" => {
                if let Some(handle) = &self.tray {
                    tray::update(
                        handle,
                        data["label"].as_str().unwrap_or("Candy"),
                        data["icon"].as_str().unwrap_or(""),
                    );
                }
            }
            "startup" => {
                if let Some(enabled) = data["enabled"].as_bool() {
                    if crate::startup(enabled).is_ok() {
                        self.auto = enabled;
                    }
                }
            }
            _ => {}
        }
    }
}

pub fn create(
    window: &gtk::Window,
    root: PathBuf,
    web: PathBuf,
    tray: Option<tray::Handle>,
    automation: bool,
) -> WebView {
    let manager = webkit2gtk::WebsiteDataManager::builder()
        .base_data_directory(root.join("web").to_string_lossy().as_ref())
        .base_cache_directory(
            glib::user_cache_dir()
                .join("candy-capture")
                .to_string_lossy()
                .as_ref(),
        )
        .build();
    let ctx = WebContext::with_website_data_manager(&manager);
    ctx.set_sandbox_enabled(true);
    assets(&ctx, web);
    if automation {
        ctx.set_automation_allowed(true);
    }
    let settings = webkit2gtk::Settings::new();
    settings.set_hardware_acceleration_policy(webkit2gtk::HardwareAccelerationPolicy::Never);
    settings.set_enable_page_cache(false);
    settings.set_enable_html5_local_storage(true);
    let content = webkit2gtk::UserContentManager::new();
    let view = WebView::builder()
        .web_context(&ctx)
        .settings(&settings)
        .user_content_manager(&content)
        .is_controlled_by_automation(automation)
        .build();
    follow_appearance(&view);
    let backend = crate::origin(&root).map(|address| Backend::new(address, &root));
    let state = Rc::new(RefCell::new(State {
        backend,
        root,
        auto: crate::autostart_path().exists(),
        tray,
    }));
    let current = state.clone();
    view.connect_decide_policy(move |_, decision, _| {
        if let Some(nav) = decision.downcast_ref::<webkit2gtk::NavigationPolicyDecision>() {
            if let Some(url) = nav
                .navigation_action()
                .and_then(|action| action.request())
                .and_then(|r| r.uri())
            {
                if url != SETUP
                    && url != current.borrow().desktop_page()
                    && !(automation && url == "about:blank")
                {
                    decision.ignore();
                    return true;
                }
            }
        }
        false
    });
    let weak = view.downgrade();
    let shell = window.clone();
    let handler = state.clone();
    content.connect_script_message_received(Some("candy"), move |_, msg| {
        if let Some(v) = weak.upgrade() {
            handler.borrow_mut().message(&v, &shell, msg);
        }
    });
    content.register_script_message_handler("candy");
    view.connect_context_menu(|_, _, _, _| true);
    if automation {
        let test_view = view.clone();
        ctx.connect_automation_started(move |_, session| {
            let v = test_view.clone();
            let config = state.clone();
            session.connect_create_web_view(None, move |_| {
                let next = v.clone();
                let startup = config.clone();
                glib::idle_add_local_once(move || startup.borrow().navigate(&next, false));
                v.clone()
            });
        });
        view.connect_close(|_| gtk::main_quit());
    } else {
        state.borrow().navigate(&view, false);
    }
    view
}
