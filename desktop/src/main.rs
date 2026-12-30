use webkit2gtk::WebViewExt;
mod backend;
mod tray;
mod window;

use gtk::{gio, glib, prelude::*};
use std::{
    env, fs, io,
    os::unix::{
        fs::{DirBuilderExt, FileTypeExt},
        net::UnixStream,
    },
    path::{Path, PathBuf},
};
use tray::Action;

fn autostart_path() -> PathBuf {
    glib::user_config_dir().join("autostart/candy-capture.desktop")
}

fn startup(enabled: bool) -> io::Result<()> {
    let path = autostart_path();
    if enabled {
        fs::create_dir_all(path.parent().unwrap())?;
        let launcher = env::var("CANDY_LAUNCHER").unwrap_or_else(|_| "candy-capture".into());
        fs::write(
            path,
            format!(
                "[Desktop Entry]\nType=Application\nName=Candy\nExec={launcher} --background\n"
            ),
        )
    } else if path.exists() {
        fs::remove_file(path)
    } else {
        Ok(())
    }
}

fn origin(root: &Path) -> Option<String> {
    if let Ok(address) = fs::read_to_string(root.join("origin")) {
        return backend::normalize(&address);
    }
    // Carry over only the public site address. Authentication uses a new native cookie jar.
    let legacy = glib::user_config_dir().join("candy-desktop/settings.json");
    let settings: serde_json::Value = serde_json::from_slice(&fs::read(legacy).ok()?).ok()?;
    backend::normalize(settings["origin"].as_str()?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let background = env::args().any(|a| a == "--background");
    if background && !autostart_path().exists() {
        return Ok(());
    }
    let socket = glib::user_runtime_dir().join("candy-capture-rs.sock");
    if !background && UnixStream::connect(&socket).is_ok() {
        return Ok(());
    }
    let root = glib::user_config_dir().join("candy-capture");
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&root)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("running.lock"))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => {
            // A concurrent first launch may still be setting up GTK.
            if !background {
                for _ in 0..60 {
                    if UnixStream::connect(&socket).is_ok() {
                        return Ok(());
                    }
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                return Err("Candy 启动超时，请再按一次快捷键".into());
            }
            return Ok(());
        }
        Err(std::fs::TryLockError::Error(err)) => return Err(err.into()),
    }
    if fs::symlink_metadata(&socket).is_ok_and(|m| m.file_type().is_socket()) {
        fs::remove_file(&socket)?;
    }
    let web = env::var_os("CANDY_WEB_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../web/build"))
        .canonicalize()?;
    let automation =
        cfg!(feature = "automation") && env::var("CANDY_DESKTOP_AUTOMATION").as_deref() == Ok("1");
    glib::set_prgname(Some("candy-capture"));
    glib::set_application_name("Candy");
    gtk::init()?;
    let win = gtk::Window::new(gtk::WindowType::Toplevel);
    win.set_title("Candy · 速记");
    win.set_decorated(false);
    win.set_resizable(false);
    win.set_default_size(500, 350);
    win.set_position(gtk::WindowPosition::Center);
    win.set_skip_taskbar_hint(true);
    win.set_skip_pager_hint(true);
    win.set_type_hint(gtk::gdk::WindowTypeHint::Dialog);
    let _ = win.set_icon_from_file(web.join("icon-192.png"));
    #[allow(deprecated)]
    let (tx, rx) = glib::MainContext::channel(glib::Priority::DEFAULT);
    let handle = tray::start(tx.clone(), fs::read(web.join("icon-32.png"))?);
    let can_hide = handle.is_some();
    let view = window::create(&win, root, web, handle, automation);
    win.add(&view);
    let shell = win.clone();
    let content = view.clone();
    rx.attach(None, move |action| {
        match action {
            Action::Quit => gtk::main_quit(),
            Action::Show => window::show(&shell, &content, false),
            Action::Settings => window::show(&shell, &content, true),
        }
        glib::ControlFlow::Continue
    });
    let service = gio::SocketService::new();
    service.add_address(
        &gio::UnixSocketAddress::new(&socket),
        gio::SocketType::Stream,
        gio::SocketProtocol::Default,
        None::<&glib::Object>,
    )?;
    service.connect_incoming(move |_, _, _| {
        let _ = tx.send(Action::Show);
        true
    });
    service.start();
    let closing = view.clone();
    win.connect_delete_event(move |w, _| {
        window::hide(w, &closing);
        glib::Propagation::Stop
    });
    let unfocused = view.clone();
    win.connect_focus_out_event(move |w, _| {
        if !automation && unfocused.uri().as_deref() != Some(window::SETUP) {
            window::hide(w, &unfocused);
        }
        glib::Propagation::Proceed
    });
    if !background || !can_hide {
        window::show(&win, &view, false);
    }
    gtk::main();
    service.stop();
    let _ = fs::remove_file(socket);
    Ok(())
}
