/**
 * KNLA LIBRARY – ONLINE MEMBERSHIP APPLICATIONS
 * ------------------------------------------------------------
 * The public form on library/index.html#membership posts here
 * (action "membership.apply"). No sign-in is needed to apply.
 *
 * Applications are saved to the PRIVATE "Membership" tab, which the
 * public API never serves. Library staff then complete the "official
 * use" columns at the counter: Identification No., amount, RR# receipt
 * number, date and staff name – exactly as on the paper form.
 *
 * Optional script property:
 *   LIBRARY_EMAIL   address notified of each new application (default library@moe.gov.ki)
 */

var MEMBERSHIP_FEES = { Adult: 5.60, Student: 3.40, Kid: 3.40 };

function handleMembershipApply_(req) {
  var f = req.form || {};

  // Spam protection: hidden field must stay empty; limit repeat submissions
  if (String(f.website || "").trim()) return { ok: true, data: { appId: "KNLA-M-000000-0000" } };

  var clean = function (k, max) { return String(f[k] == null ? "" : f[k]).replace(/\s+/g, " ").trim().slice(0, max || 200); };
  var data = {
    FirstName: clean("firstName", 80), Surname: clean("surname", 80), Category: clean("category", 10),
    Gender: clean("gender", 20), GuardianName: clean("guardianName", 120),
    HomeAddress: clean("homeAddress", 250), WorkAddress: clean("workAddress", 250), SchoolAddress: clean("schoolAddress", 250),
    Email: clean("email", 120).toLowerCase(), Mobile: clean("mobile", 30), OfficialPhone: clean("officialPhone", 30),
    SchoolPhone: clean("schoolPhone", 30), FirstTime: clean("firstTime", 3), PreviousYear: clean("previousYear", 10),
    UnreturnedBooks: clean("unreturnedBooks", 3), PrintedName: clean("printedName", 120)
  };

  var errors = [];
  if (!data.FirstName || !data.Surname) errors.push("first name and surname");
  if (!MEMBERSHIP_FEES.hasOwnProperty(data.Category)) errors.push("category (Adult, Student or Kid)");
  if (["Female", "Male", "Other"].indexOf(data.Gender) === -1) errors.push("gender");
  if ([data.HomeAddress, data.WorkAddress, data.SchoolAddress].filter(String).length < 2) errors.push("at least two contact addresses");
  if (!data.Mobile && !data.Email) errors.push("a mobile number or e-mail address");
  if (data.Email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.Email)) errors.push("a valid e-mail address");
  if (["Yes", "No"].indexOf(data.FirstTime) === -1) errors.push("whether this is your first time joining");
  if (["Yes", "No"].indexOf(data.UnreturnedBooks) === -1) errors.push("whether you have unreturned library books");
  if (data.Category === "Kid" && !data.GuardianName) errors.push("parent or guardian name");
  if (!(f.agreePenalty && f.agreeLateFee && f.agreeReplacement)) errors.push("agreement to the library rules (questions 3–5)");
  if (!f.birthCertificate) errors.push("confirmation that you will bring a birth certificate");
  if (!f.declaration || !data.PrintedName) errors.push("the declaration and your printed name");
  if (errors.length) return { ok: false, error: "Please complete: " + errors.join(", ") + ".", code: 400 };

  var cache = CacheService.getScriptCache();
  var rateKey = "mem:" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    (data.FirstName + "|" + data.Surname + "|" + data.Mobile + "|" + data.Email).toLowerCase()));
  var recent = cache.get(rateKey);
  if (recent) return { ok: true, data: { appId: recent, repeat: true, fee: MEMBERSHIP_FEES[data.Category] } };

  var appId = "KNLA-M-" + Utilities.formatDate(new Date(), "Pacific/Tarawa", "yyMMdd") + "-" +
              ("000" + Math.floor(Math.random() * 10000)).slice(-4);
  data.AppID = appId;
  data.SubmittedAt = new Date();
  data.Status = "New – awaiting visit";
  data.Fee = MEMBERSHIP_FEES[data.Category].toFixed(2);
  data.AgreedRules = "Yes";
  data.BringsBirthCertificate = "Yes";

  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { Db.insertMembership(data); } finally { lock.releaseLock(); }
  cache.put(rateKey, appId, 600);

  sendMembershipEmails_(data);
  return { ok: true, data: { appId: appId, fee: data.Fee } };
}

function sendMembershipEmails_(d) {
  var libraryEmail = setting_("LIBRARY_EMAIL", "library@moe.gov.ki");
  var name = d.FirstName + " " + d.Surname;
  try {
    MailApp.sendEmail({
      to: libraryEmail,
      subject: "New library membership application " + d.AppID + " – " + name,
      body: "A new membership application was submitted online.\n\n" +
            "Application no.: " + d.AppID + "\nName: " + name + "\nCategory: " + d.Category + " (fee $" + d.Fee + ")\n" +
            "Mobile: " + (d.Mobile || "-") + "\nE-mail: " + (d.Email || "-") + "\n\n" +
            "Full details are in the Membership tab of the KNLA Catalogue sheet."
    });
  } catch (e) { console.error("Library notification failed", e); }

  if (!d.Email) return;
  try {
    MailApp.sendEmail({
      to: d.Email,
      replyTo: libraryEmail,
      name: "Kiribati National Library",
      subject: "Your library membership application " + d.AppID,
      body: "Mauri " + d.FirstName + ",\n\n" +
            "Thank you for applying for membership of the Kiribati National Library.\n\n" +
            "Application no.: " + d.AppID + "\nCategory: " + d.Category + "\nMembership fee: $" + d.Fee + " per year\n\n" +
            "To complete your membership, please visit the library counter in Bairiki (close to Bairiki Square) and bring:\n" +
            "  • your application number (" + d.AppID + ")\n" +
            "  • your birth certificate (the original can be collected after staff have viewed it)\n" +
            "  • the membership fee of $" + d.Fee + "\n\n" +
            "Library opening hours: Mon–Tue 9:00 am – 5:00 pm, Wed 9:00 am – 4:00 pm, Thu closed, " +
            "Fri 9:00 am – 4:00 pm, Sat 9:30 am – 3:30 pm.\n\n" +
            "Questions? Call 7502 1254 or reply to this e-mail.\n\nKiribati National Library and Archives"
    });
  } catch (e) { console.error("Applicant confirmation failed", e); }
}
