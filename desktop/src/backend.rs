use gtk::glib;
use serde_json::Value;
use soup::prelude::*;
use std::path::Path;
use url::Url;

// Each server gets both its own web storage origin and its own cookie jar.
// Credentials never travel via the command line, the tray, or a local HTTP port.
pub struct Backend {
    pub origin: String,
    pub page: String,
    session: soup::Session,
}

pub fn normalize(input: &str) -> Option<String> {
    let url = Url::parse(input.trim()).ok()?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

fn allowed(method: &str, path: &str) -> bool {
    match (method, path) {
        ("GET", "/api/health" | "/api/auth/me")
        | ("POST", "/api/auth/login" | "/api/auth/logout" | "/api/sync") => true,
        ("GET", other) => other
            .strip_prefix("/api/sync?since=")
            .is_some_and(|rev| rev.parse::<u64>().is_ok()),
        _ => false,
    }
}

impl Backend {
    pub fn new(origin: String, root: &Path) -> Self {
        let hash =
            glib::compute_checksum_for_data(glib::ChecksumType::Sha256, origin.as_bytes()).unwrap();
        let session = soup::Session::new();
        session.set_timeout(15);
        let jar = soup::CookieJarDB::new(
            root.join(format!("site-{hash}.sqlite")).to_str().unwrap(),
            false,
        );
        session.add_feature(&jar);
        Self {
            origin,
            session,
            page: format!("candy://s-{hash}/capture"),
        }
    }

    pub fn request(&self, data: &Value, callback: impl FnOnce(u32, String) + 'static) {
        let method = data["method"].as_str().unwrap_or("");
        let path = data["path"].as_str().unwrap_or("");
        if !allowed(method, path) {
            return callback(403, String::new());
        }
        let Ok(msg) = soup::Message::new(method, &format!("{}{path}", self.origin)) else {
            return callback(0, String::new());
        };
        msg.set_flags(soup::MessageFlags::NO_REDIRECT);
        if let (Some(user), Some(headers)) = (data["user"].as_str(), msg.request_headers()) {
            if !user.is_empty()
                && user.len() <= 64
                && user.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            {
                headers.replace("X-Candy-User", user);
            }
        }
        if method == "POST" {
            if let Some(headers) = msg.request_headers() {
                headers.replace("Origin", &self.origin);
            }
            let body = data["body"].as_str().unwrap_or("");
            msg.set_request_body_from_bytes(
                Some("application/json"),
                Some(&glib::Bytes::from(body.as_bytes())),
            );
        }
        let reply = msg.clone();
        self.session.send_and_read_async(
            &msg,
            glib::Priority::DEFAULT,
            None::<&gtk::gio::Cancellable>,
            move |result| match result {
                Ok(bytes) => callback(
                    reply.status_code(),
                    String::from_utf8_lossy(&bytes).into_owned(),
                ),
                Err(_) => callback(0, String::new()),
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins_and_routes() {
        assert_eq!(
            normalize("https://example.com/").as_deref(),
            Some("https://example.com")
        );
        assert!(normalize("http://127.0.0.1:3000").is_some());
        for invalid in [
            "http://example.com",
            "file:///tmp/x",
            "https://a@b",
            "https://a/path",
        ] {
            assert!(normalize(invalid).is_none());
        }
        assert!(allowed("GET", "/api/sync?since=10"));
        assert!(!allowed("GET", "/api/sync?since=0&x=1"));
        assert!(!allowed("GET", "/api/export"));
    }
}
