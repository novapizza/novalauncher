//! The changelog text of a GitHub release, for View Changelog (NOV-109).

use reqwest::Url;

use super::{ReleaseNotes, System, MAX_MANIFEST_BYTES};

/// The tags to look the release of `version` up by, best first: `v` +
/// version, then the bare version, or the bare version first when the
/// manifest's release link (`linked_tag`) is tagged that way. A version that
/// already starts with `v` is its own tag. Only `[A-Za-z0-9._+-]` versions
/// give tags, as the tag becomes part of an API URL path.
pub fn release_tags(version: &str, linked_tag: Option<&str>) -> Vec<String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-');
    if version.is_empty() || !version.chars().all(plain) || version.contains("..") {
        return Vec::new();
    }
    if version.starts_with('v') {
        return vec![version.to_owned()];
    }
    let (v_tag, bare) = (format!("v{version}"), version.to_owned());
    if linked_tag == Some(version) {
        vec![bare, v_tag]
    } else {
        vec![v_tag, bare]
    }
}

/// `owner`, `repo` and tag of a `https://github.com/<owner>/<repo>/releases/tag/<tag>`
/// link, the `notes` NovaProxy and NovaQuire write (novaproxy
/// `scripts/write-release-manifest.mjs`). Owner and repo are limited to
/// `[A-Za-z0-9._-]`, as they become part of an API URL path.
fn release_link(notes: &str) -> Option<(String, String, String)> {
    let url = Url::parse(notes.trim()).ok()?;
    let exact = url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    if !exact {
        return None;
    }
    let name = |text: &str| {
        !text.is_empty()
            && !text.starts_with('.')
            && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    let segments: Vec<&str> = url.path_segments()?.collect();
    match segments.as_slice() {
        [owner, repo, "releases", "tag", tag] if name(owner) && name(repo) => {
            Some((owner.to_string(), repo.to_string(), tag.to_string()))
        }
        _ => None,
    }
}

/// The body of the GitHub release of `notes.version`, in the repo the
/// `notes` release link names. `None` when there is no such link or version,
/// or the release cannot be read: the UI then shows the link.
pub fn github_changelog(notes: &ReleaseNotes, system: &dyn System) -> Option<String> {
    let (owner, repo, linked_tag) = release_link(notes.notes.as_deref()?)?;
    let version = notes.version.as_deref()?;
    let mut text = None;
    for tag in release_tags(version, Some(&linked_tag)) {
        let url = Url::parse(&format!("https://api.github.com/repos/{owner}/{repo}/releases/tags/{tag}")).ok()?;
        // Not found: try the next tag. Any other failure ends the lookup.
        text = system.fetch_github(&url, MAX_MANIFEST_BYTES).ok()?;
        if text.is_some() {
            break;
        }
    }
    let release: serde_json::Value = serde_json::from_str(&text?).ok()?;
    release.get("body")?.as_str().filter(|body| !body.trim().is_empty()).map(str::to_owned)
}

/// The `release_notes` command's value: [`ReleaseNotes::payload`] plus
/// `changelog`, the GitHub release body or `null` (see the module docs).
pub fn release_notes_payload(notes: &ReleaseNotes, system: &dyn System) -> serde_json::Value {
    let mut payload = notes.payload();
    payload["changelog"] = serde_json::json!(github_changelog(notes, system));
    payload
}
