// KNLA Library – online membership application form
(function () {
  "use strict";
  var form = document.getElementById("mem-form");
  if (!form) return;
  var CFG = window.KNLA_CONFIG || {};
  var API = CFG.STAFF_API_URL || CFG.API_URL || "";
  var msg = document.getElementById("mem-msg");

  function val(name) { var el = form.elements[name]; return el ? (el.type === "checkbox" ? el.checked : String(el.value || "").trim()) : ""; }
  function show(id, on) { document.getElementById(id).hidden = !on; }
  function esc(v) { return String(v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  form.addEventListener("change", function () {
    show("mem-guardian", val("category") === "Kid");
    show("mem-prev", val("firstTime") === "No");
    show("mem-unret", val("unreturnedBooks") === "Yes");
  });

  function check() {
    var e = [];
    if (!val("firstName") || !val("surname")) e.push("first name and surname");
    if (!val("category")) e.push("category");
    if (!val("gender")) e.push("gender");
    if (val("category") === "Kid" && !val("guardianName")) e.push("parent or guardian name");
    if ([val("homeAddress"), val("workAddress"), val("schoolAddress")].filter(Boolean).length < 2) e.push("at least two contact addresses");
    if (!val("mobile") && !val("email")) e.push("a mobile number or e-mail address");
    if (val("email") && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val("email"))) e.push("a valid e-mail address");
    if (!val("firstTime")) e.push("question 1");
    if (!val("unreturnedBooks")) e.push("question 2");
    if (!(val("agreePenalty") && val("agreeLateFee") && val("agreeReplacement"))) e.push("questions 3–5");
    if (!val("birthCertificate")) e.push("question 6 (birth certificate)");
    if (!val("declaration") || !val("printedName")) e.push("the declaration and your printed name");
    return e;
  }

  form.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var errs = check();
    if (errs.length) { msg.hidden = false; msg.textContent = "Please complete: " + errs.join(", ") + "."; msg.scrollIntoView({ block: "center" }); return; }
    if (!API) { msg.hidden = false; msg.textContent = "Online applications are not available yet. Please apply at the library counter."; return; }

    var data = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      if (el.type === "checkbox") data[el.name] = el.checked;
      else if (el.type === "radio") { if (el.checked) data[el.name] = el.value; }
      else data[el.name] = el.value;
    });

    var btn = document.getElementById("mem-submit");
    btn.disabled = true; btn.textContent = "Sending…"; msg.hidden = true;
    try {
      var res = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "membership.apply", form: data }) });
      var out = await res.json();
      if (!out.ok) throw new Error(out.error || "Something went wrong.");
      form.hidden = true;
      var done = document.getElementById("mem-done");
      done.hidden = false;
      done.innerHTML =
        '<div class="callout"><strong>Application received – thank you!</strong></div>' +
        '<p>Your application number is <strong class="appno">' + esc(out.data.appId) + '</strong>. Please write it down' +
        (data.email ? " (we have also e-mailed it to you)" : "") + '.</p>' +
        '<p>To complete your membership, visit the library counter in Bairiki (close to Bairiki Square) and bring:</p>' +
        '<ul><li>your application number</li><li>your birth certificate</li><li>the membership fee of <strong>$' + esc(out.data.fee || "") + '</strong></li></ul>' +
        '<p class="hint">Questions? Call <a href="tel:+68675021254">7502 1254</a> or e-mail <a href="mailto:library@moe.gov.ki">library@moe.gov.ki</a>.</p>';
      done.scrollIntoView({ block: "center" });
    } catch (e) {
      msg.hidden = false;
      msg.textContent = (e.message && e.message.indexOf("Please complete") === 0 ? e.message :
        "Sorry, the application could not be sent (" + e.message + "). Please try again, or apply at the library counter.");
      btn.disabled = false; btn.textContent = "Submit application";
    }
  });
})();
