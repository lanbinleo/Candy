use base64::Engine;
use gtk::{gdk_pixbuf::Pixbuf, glib};
use ksni::{blocking::TrayMethods, menu::StandardItem, Icon, MenuItem, ToolTip};
use std::io::Cursor;

#[derive(Clone, Copy)]
pub enum Action {
    Show,
    Settings,
    Quit,
}

pub struct Tray {
    tx: glib::Sender<Action>,
    title: String,
    icon: Vec<Icon>,
}

impl ksni::Tray for Tray {
    fn id(&self) -> String {
        "candy-capture".into()
    }
    fn title(&self) -> String {
        self.title.clone()
    }
    fn icon_pixmap(&self) -> Vec<Icon> {
        self.icon.clone()
    }
    fn tool_tip(&self) -> ToolTip {
        ToolTip {
            title: self.title.clone(),
            ..Default::default()
        }
    }
    fn activate(&mut self, _: i32, _: i32) {
        let _ = self.tx.send(Action::Show);
    }
    fn menu(&self) -> Vec<MenuItem<Self>> {
        [
            ("打开 Candy", Action::Show),
            ("设置", Action::Settings),
            ("退出", Action::Quit),
        ]
        .into_iter()
        .map(|(label, action)| {
            StandardItem {
                label: label.into(),
                activate: Box::new(move |this: &mut Self| {
                    let _ = this.tx.send(action);
                }),
                ..Default::default()
            }
            .into()
        })
        .collect()
    }
}

fn icon(data: Vec<u8>) -> Option<Icon> {
    let pb = Pixbuf::from_read(Cursor::new(data)).ok()?;
    let (width, height) = (pb.width(), pb.height());
    if width > 128 || height > 128 || pb.n_channels() != 4 {
        return None;
    }
    let bytes = pb.read_pixel_bytes();
    let data = bytes
        .chunks(pb.rowstride() as usize)
        .flat_map(|row| {
            row.chunks_exact(4)
                .take(width as usize)
                .flat_map(|p| [p[3], p[0], p[1], p[2]])
        })
        .collect();
    Some(Icon {
        width,
        height,
        data,
    })
}

pub type Handle = ksni::blocking::Handle<Tray>;

pub fn start(tx: glib::Sender<Action>, image: Vec<u8>) -> Option<Handle> {
    let tray = Tray {
        tx,
        title: "Candy".into(),
        icon: icon(image).into_iter().collect(),
    };
    tray.assume_sni_available(true)
        .spawn()
        .map_err(|e| eprintln!("托盘不可用: {e}"))
        .ok()
}

pub fn update(handle: &Handle, label: &str, image: &str) {
    if image.len() > 50000 {
        return;
    }
    let Some(payload) = image.strip_prefix("data:image/png;base64,") else {
        return;
    };
    let Some(pixmap) = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()
        .and_then(icon)
    else {
        return;
    };
    handle.update(|tray| {
        tray.title = label.chars().take(100).collect();
        tray.icon = vec![pixmap];
    });
}
