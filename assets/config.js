// =============================================================
// KNLA website settings
// =============================================================
// After you deploy the Apps Script (see apps-script/Code.gs),
// paste its Web App URL (ending in /exec) between the quotes below.
//
// While API_URL is empty, the site uses the sample data in /data/
// so you can test the search before the Google Sheet is ready.
// =============================================================

window.KNLA_CONFIG = {
  // Public catalogue API (and, after the upgrade, the staff API too)
  API_URL: "https://script.google.com/macros/s/AKfycbxl9OsjGxQ_6kSkqOZLbdHLlLkvlfqsunavTOMlFPZ82jQBrpYcE-ESqAGKKCah5X66/exec",

  // ---- Archives staff portal (archives/staff/) ----
  // Leave STAFF_API_URL empty to use the same Apps Script deployment as API_URL.
  STAFF_API_URL: "",
  // Web OAuth client ID from Google Cloud Console (this is public, not a secret).
  GOOGLE_CLIENT_ID: "454956373909-k460eistucditv8b1sf1p46gdqpc6bjg.apps.googleusercontent.com",
  WORKSPACE_DOMAIN: "moe.gov.ki"
};
