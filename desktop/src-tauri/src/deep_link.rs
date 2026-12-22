//! The `studiolo://capture?url=` link. Any web page can open it, so the page address is treated as
//! untrusted input: only an `http` or `https` address up to 2,000 characters is kept, and it only
//! prefills the capture field.

use url::Url;

const SCHEME: &str = "studiolo";
const ACTION: &str = "capture";
const MAX_URL: usize = 2000;

/// The in-app path to open for a deep link, or `None` when the link is not an acceptable capture
/// request.
pub fn capture_path(link: &str) -> Option<String> {
    let link = Url::parse(link.trim()).ok()?;
    if link.scheme() != SCHEME || link.host_str() != Some(ACTION) {
        return None;
    }
    if !matches!(link.path(), "" | "/") || !link.username().is_empty() || link.password().is_some()
    {
        return None;
    }
    let target = link
        .query_pairs()
        .find(|(key, _)| key == "url")
        .map(|(_, value)| value.into_owned())?;
    let target = page_address(&target)?;
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    query.append_pair("url", &target);
    Some(format!("/capture?{}", query.finish()))
}

/// A page address the app is allowed to put in the capture field.
fn page_address(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.chars().count() > MAX_URL
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    if url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    Some(raw.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target_of(link: &str) -> Option<String> {
        let path = capture_path(link)?;
        let page = Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
        if page.path() != "/capture" {
            return None;
        }
        page.query_pairs()
            .find(|(key, _)| key == "url")
            .map(|(_, value)| value.into_owned())
    }

    #[test]
    fn keeps_http_and_https_page_addresses() {
        let encoded = url::form_urlencoded::byte_serialize(b"https://example.org/a?b=1&c=2");
        let link = format!("studiolo://capture?url={}", encoded.collect::<String>());
        assert_eq!(
            target_of(&link).as_deref(),
            Some("https://example.org/a?b=1&c=2")
        );

        let http = url::form_urlencoded::byte_serialize(b"http://example.org/plain");
        let link = format!("studiolo://capture?url={}", http.collect::<String>());
        assert_eq!(
            target_of(&link).as_deref(),
            Some("http://example.org/plain")
        );
    }

    #[test]
    fn keeps_addresses_up_to_the_limit() {
        let prefix = "https://example.org/?q=";
        let exact = format!("{prefix}{}", "a".repeat(MAX_URL - prefix.len()));
        assert_eq!(exact.chars().count(), MAX_URL);
        let encoded: String = url::form_urlencoded::byte_serialize(exact.as_bytes()).collect();
        assert_eq!(
            target_of(&format!("studiolo://capture?url={encoded}")).as_deref(),
            Some(exact.as_str())
        );
    }

    #[test]
    fn drops_other_schemes() {
        for address in [
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "data:text/html,hello",
            "studiolo://capture?url=https://example.org/",
            "ftp://example.org/file",
        ] {
            let encoded: String =
                url::form_urlencoded::byte_serialize(address.as_bytes()).collect();
            assert_eq!(
                target_of(&format!("studiolo://capture?url={encoded}")),
                None,
                "should drop {address}"
            );
        }
    }

    #[test]
    fn drops_long_addresses() {
        let long = format!("https://example.org/?q={}", "a".repeat(MAX_URL));
        let encoded: String = url::form_urlencoded::byte_serialize(long.as_bytes()).collect();
        assert_eq!(
            target_of(&format!("studiolo://capture?url={encoded}")),
            None
        );
    }

    #[test]
    fn drops_malformed_links_and_addresses() {
        for link in [
            "",
            "not a link",
            "studiolo://capture",
            "studiolo://capture?url=",
            "studiolo://other?url=https%3A%2F%2Fexample.org%2F",
            "https://example.com/?url=https%3A%2F%2Fexample.org%2F",
            "studiolo://capture/path?url=https%3A%2F%2Fexample.org%2F",
            "studiolo://user@capture?url=https%3A%2F%2Fexample.org%2F",
        ] {
            assert_eq!(capture_path(link), None, "should drop {link}");
        }
        for address in [
            "not a url",
            "https://",
            "//example.org/a",
            "https://exa mple.org/",
            "https://example.org/a\nb",
            "https://user:pass@example.org/",
        ] {
            let encoded: String =
                url::form_urlencoded::byte_serialize(address.as_bytes()).collect();
            assert_eq!(
                target_of(&format!("studiolo://capture?url={encoded}")),
                None,
                "should drop {address}"
            );
        }
    }
}
