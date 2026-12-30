//! Hot path for niri: wake the running window without loading GTK or WebKit again.
use std::{
    env,
    os::unix::{net::UnixStream, process::CommandExt},
    path::PathBuf,
    process::Command,
};

fn main() -> std::io::Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if let Some(dir) = env::var_os("XDG_RUNTIME_DIR") {
        let socket = PathBuf::from(dir).join("candy-capture-rs.sock");
        if args.is_empty() && socket.is_absolute() && UnixStream::connect(socket).is_ok() {
            return Ok(());
        }
    }
    // Cold launches and background startup are serialized by the UI process lock.
    let shell = env::current_exe()?.with_file_name(".candy-desktop");
    Err(Command::new(shell).args(args).exec())
}
