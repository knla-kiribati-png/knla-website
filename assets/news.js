// KNLA News & Announcements
// Reads the "News" tab of the KNLA Catalogue Google Sheet through the public
// API. Staff just add a row to the sheet – the website updates within 5 minutes.
// Columns: Date | Title | Summary | Details | Link | Status
// Status: leave blank or "Published" to show; "Draft" or "Hide" keeps it off the site.
// If the sheet can't be reached, the page keeps the text already written in the HTML.
(function () {
  "use strict";
  var API = (window.KNLA_CONFIG || {}).API_URL;
  var home = document.getElementById("home-news");
  var list = document.getElementById("news-list");
  if (!API || (!home && !list)) return;
  var base = list ? "" : "news/";

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function inline(t) {
    return esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  // Simple formatting for the Details column: "## " heading, "- " bullet, **bold**, links, blank line = new paragraph
  function format(text) {
    var out = [], inList = false;
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var l = line.trim();
      if (/^[-•*]\s+/.test(l)) {
        if (!inList) { out.push("<ul>"); inList = true; }
        out.push("<li>" + inline(l.replace(/^[-•*]\s+/, "")) + "</li>"); return;
      }
      if (inList) { out.push("</ul>"); inList = false; }
      if (!l) return;
      if (/^#{1,3}\s+/.test(l)) out.push("<h3>" + inline(l.replace(/^#+\s+/, "")) + "</h3>");
      else out.push("<p>" + inline(l) + "</p>");
    });
    if (inList) out.push("</ul>");
    return out.join("");
  }
  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  function parseDate(s) {
    s = String(s || "").trim(); var m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return new Date(+m[1], m[2] - 1, +m[3]);
    if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(s))) return new Date(+m[3] < 100 ? 2000 + +m[3] : +m[3], m[2] - 1, +m[1]); // day first
    if ((m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})/i.exec(s)) && MONTHS[m[2].toLowerCase()] != null) return new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
    var d = new Date(s); return isNaN(d) ? null : d;
  }
  function nice(d, raw) { return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : esc(raw); }

  fetch(API + "?table=News").then(function (r) { return r.json(); }).then(function (rows) {
    if (!Array.isArray(rows)) return;
    var posts = rows.map(function (r, i) { return { r: r, i: i, d: parseDate(r.Date) }; })
      .filter(function (p) { return String(p.r.Title || "").trim() && !/^(draft|hide|hidden|no)$/i.test(String(p.r.Status || "").trim()); })
      .sort(function (a, b) { return ((b.d ? b.d.getTime() : 0) - (a.d ? a.d.getTime() : 0)) || (b.i - a.i); });
    if (!posts.length) return;

    if (home) {
      home.innerHTML = posts.slice(0, 4).map(function (p) {
        var r = p.r, more = r.Details ? ' <a href="' + base + '#post-' + (p.i + 2) + '">Read more</a>' : (r.Link ? ' <a href="' + esc(r.Link) + '">More</a>' : "");
        return '<p><strong>' + esc(r.Title) + '</strong>' + (p.d || r.Date ? ' <span class="hint">· ' + nice(p.d, r.Date) + '</span>' : "") +
          (r.Summary ? ' – ' + inline(r.Summary) : "") + more + '</p>';
      }).join("") + (posts.length > 4 ? '<p><a href="' + base + '">All news and announcements</a></p>' : "");
    }
    if (list) {
      list.innerHTML = posts.map(function (p) {
        var r = p.r;
        return '<article class="card news-post" id="post-' + (p.i + 2) + '" style="margin-bottom:16px">' +
          '<h2>' + esc(r.Title) + '</h2>' +
          (p.d || r.Date ? '<p class="hint">' + nice(p.d, r.Date) + '</p>' : "") +
          (r.Summary ? '<p><strong>' + inline(r.Summary) + '</strong></p>' : "") +
          format(r.Details) +
          (r.Link ? '<p><a href="' + esc(r.Link) + '">' + (/^https?:/.test(r.Link) ? "More information" : "Read more") + '</a></p>' : "") +
          '</article>';
      }).join("");
      if (location.hash) { var el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
    }
  }).catch(function () { /* keep the built-in text */ });
})();
