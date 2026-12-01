// The body of a GitHub release, shown by View Changelog (NOV-109).

// Same escaping as view.js: text is shown as text, never as HTML.
function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// [text](url) and ![alt](url), with one level of parentheses in the URL.
const LINK = /!?\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g;

// A line's text, escaped first; then **bold** and `code` (whose content is
// already escaped) become tags. Links keep only their text: the launcher
// opens no links, and a link in the webview would replace the app.
function inline(text) {
  return esc(text.replace(LINK, "$1"))
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

// Untrusted markdown as a small, safe subset: # headings, - * + bullets and
// paragraphs, with bold and inline code. Everything else stays text, so no
// tag or attribute from the body ever reaches the page.
export function releaseBodyHtml(body) {
  let html = "";
  let list = false;
  for (const raw of String(body ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^[-*+•]\s+(.*)$/);
    if (bullet && !list) html += "<ul>";
    if (!bullet && list) html += "</ul>";
    list = Boolean(bullet);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (bullet) html += `<li>${inline(bullet[1])}</li>`;
    else if (heading) html += `<h4>${inline(heading[1])}</h4>`;
    else html += `<p>${inline(line)}</p>`;
  }
  return list ? `${html}</ul>` : html;
}
