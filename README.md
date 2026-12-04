# KNLA Website – Stage 1

Kiribati National Library and Archives website: static pages hosted on **GitHub Pages**, with the catalogue data kept in a **Google Sheet** (MoE Google Workspace) and served by **Google Apps Script**.

## What's in this folder

| Path | What it is |
|---|---|
| `index.html` | Home page |
| `library/index.html` | Library: catalogue search (OPAC + bookmarks + online copies), hours/rules/fees, membership, other resources |
| `archives/index.html` | Archives: archives search + metadata, access rules/fees, access requests |
| `assets/style.css` | Design for all pages |
| `assets/search.js` | Search code shared by Library and Archives |
| `assets/config.js` | **The one setting you edit**: the Apps Script URL |
| `data/*.json` | Sample data, used until the Google Sheet is connected |
| `data/*-sheet-template.csv` | Column layouts to import into the Google Sheet |
| `apps-script/Code.gs` | Backend code to paste into the Google Sheet's Apps Script |

Anything marked **[EDIT]** in red on the pages is placeholder text to replace with real KNLA information.

---

## Step 1 – Put the site on GitHub Pages

1. Create a GitHub account/organization with a Ministry email (e.g. organization `knla-kiribati`).
2. Create a new **public** repository, e.g. `knla-website`.
3. Click **Add file → Upload files**, drag in **everything in this folder** (keep the folders), and commit.
4. Go to **Settings → Pages** → Source: *Deploy from a branch* → Branch: `main` / `(root)` → Save.
5. After 1–2 minutes the site is live at `https://knla-kiribati.github.io/knla-website/`.

The search works right away using the sample data.

## Step 2 – Create the Google Sheet (MoE Workspace)

1. In Google Drive (moe.gov.ki account) create a **Shared Drive** called `KNLA Website`.
2. Inside it, create a Google Sheet called `KNLA Catalogue`.
3. Rename the first tab to `Catalogue`; add a second tab `Archives`.
4. In each tab: **File → Import → Upload** the matching CSV from `data/` → *Replace current sheet*.
5. Replace the sample rows with real records. Keep row 1 headers exactly as they are.

**Columns**

- `Catalogue`: ID, Title, Author, Year, Subject, Type, CallNumber, Status, OnlineCopy
  - `Status`: *Available*, *On loan* or *Reference only*
  - `OnlineCopy`: a Google Drive link to the PDF (file shared as "Anyone with the link – Viewer"), or leave blank
- `Archives`: RefNo, Title, Creator, DateRange, Series, Format, Extent, Access, Description
  - `Access`: *Open* or *Restricted*
- Add a column whose name starts with `_` (e.g. `_StaffNotes`) for internal notes – it is never shown publicly.

## Step 3 – Connect the Sheet to the website

1. In the Sheet: **Extensions → Apps Script**, paste the contents of `apps-script/Code.gs`, save.
2. **Deploy → New deployment** → type **Web app** → Execute as **Me** → Who has access **Anyone** → Deploy → authorise.
3. Copy the **Web app URL** (ends in `/exec`).
4. On GitHub, open `assets/config.js` → edit (pencil) → paste the URL into `API_URL: ""` → commit.
5. Reload the website – the search now shows the real Sheet data (changes appear within ~5 minutes).

> If "Anyone" is not offered in step 2, the MoE Workspace admin has blocked public web apps. Ask them to allow it for this project.

## Step 4 – Custom domain (later)

1. Ask the .gov.ki DNS administrator to add a CNAME record: `knla.gov.ki` → `knla-kiribati.github.io`
   (for a root domain they may need GitHub's A records instead – see GitHub docs "Managing a custom domain").
2. In **Settings → Pages → Custom domain**, enter `knla.gov.ki` and tick **Enforce HTTPS**.
3. Library and Archives will be at `knla.gov.ki/library/` and `knla.gov.ki/archives/`.
   `library.knla.gov.ki` / `archives.knla.gov.ki` can redirect there later.

## Coming next

- **Stage 3** – Online membership and archive access request forms → saved to a private Sheet.
- **Stage 4** – Staff dashboard (moe.gov.ki logins only): confirm payment → automatic PDF receipt email → approval to borrow / access email.

## Notes

- Bookmarks are saved in each visitor's own browser (no login needed).
- Never put personal data (members, requests, payments) in the `Catalogue` or `Archives` tabs or in this GitHub repository – the repository is public.

---

# Stage 2 – Archives Management System (Google Workspace)

Staff portal: **`archives/staff/`** (linked as "Staff sign-in" in the Archives page footer).

## How it fits together

| Part | What it does |
|---|---|
| Website (GitHub Pages) | The main application: public pages + the staff portal. Holds **no secrets**. |
| Google sign-in | Staff sign in with their **@moe.gov.ki** account. The server checks every request with Google. |
| Apps Script (`apps-script/*.gs`) | The server: roles, uploads, file access, audit log, settings, sync checks, backups. |
| Google Drive (Shared Drive) | Stores the scanned files, **private**, never shared by link. |
| Google Sheet tabs | The database for now: `Archives` (records), `Documents`, `Staff`, `Audit`, `SyncLog`. All data access is in `Db.gs`, so it can move to PostgreSQL later by rewriting only that file. |

**Roles:** *Viewer* (search, preview non-confidential files) · *Archivist* (+ upload, edit records, confidential files, download, print) · *Admin* (+ staff access, audit log, settings, sync, backups).

Drive layout: `KNLA Archives / Records / <Year> / <Island> / <Category> / <RefNo> / <RefNo>_01_<file>.pdf`, plus `_Backups/`.

## One-time setup (Workspace admin + KNLA admin, about 30 minutes)

### A. Shared Drive (Google Drive)
1. Create a Shared Drive **KNLA Archives**. Add only KNLA archives staff and the account that owns the Apps Script.
2. Shared Drive settings → turn **off** "Allow people outside moe.gov.ki to access files" and "Allow people who aren't shared drive members to access files".
3. Open the Shared Drive and copy its ID from the address bar (the part after `/folders/`). This is the **ROOT_FOLDER_ID**.

### B. Google Cloud project + OAuth client (free, no billing needed)
1. Go to console.cloud.google.com with an moe.gov.ki account → **New project**, e.g. `knla-archives`. Note the **project ID**.
2. **APIs & Services → OAuth consent screen** → User type **Internal** → app name "KNLA Archives Staff Portal" → support e-mail → Save. (Scopes: just the defaults: email, profile, openid.)
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → type **Web application**.
   - Authorised JavaScript origins: `https://knla-kiribati-png.github.io` (add `https://knla.gov.ki` later if you use a custom domain).
   - No redirect URIs or client secret are needed.
4. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). It is public, not a secret.

### C. Apps Script
1. Open the **KNLA Catalogue** Sheet → Extensions → Apps Script.
2. Keep `Code.gs`. Add five new script files (➕ → Script) named `Db`, `Staff`, `Drive`, `Admin`, `Membership`, and paste in the matching files from `apps-script/`.
3. **Project Settings → Script properties** → add:
   - `OAUTH_CLIENT_ID` = the Client ID from B4
   - `ALLOWED_DOMAIN` = `moe.gov.ki`
   - `ADMIN_EMAILS` = `tnabuange@moe.gov.ki` (permanent admins, comma-separated)
   - `ROOT_FOLDER_ID` = the ID from A3
   - `GCP_PROJECT_ID` = the project ID from B1
4. Project Settings → Time zone **Pacific/Tarawa**.
5. In the editor choose function **setup** → **Run** → approve the permissions (Sheets, Drive, external requests, triggers). This creates the tabs, the Drive folders and the nightly backup + sync check.
6. **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy.** The URL stays the same, so the public search keeps working.

### D. Website
1. Edit `assets/config.js` on GitHub → set `GOOGLE_CLIENT_ID` to the Client ID → commit. (`STAFF_API_URL` can stay empty: it uses `API_URL`.)
2. Open `https://knla-kiribati-png.github.io/knla-website/archives/staff/` → sign in → **Staff access** tab → add each staff member with their role.

## Daily use
- **Records**: search, filter by island/year/category/access, open a record to see and open its documents. Archivists can create and edit records.
- **Upload**: choose the reference number (Year/Island/Category fill in from the record), pick one or more files, tick *Confidential* if needed. Identical files are detected and you are asked before storing a duplicate.
- **Audit log**: every sign-in, search, view, download, print, upload, edit, denial and setting change, with the staff e-mail.
- **Settings**: connection status, storage by category, sync problems, backups, and the Workspace settings.

## Security notes
- Drive files are never shared by link. The browser gets file contents only after the server checks the person's role, and each access is logged.
- A Viewer's preview hides the PDF viewer's download/print buttons, but anything shown on screen can still be photographed or captured. Keep truly sensitive files *Confidential* (Archivists/Admins only).
- `Documents`, `Staff`, `Audit` and `SyncLog` are never served by the public API (`PUBLIC_TABLES` in `Code.gs` lists only `Catalogue` and `Archives`). Columns starting with `_` are hidden from the public.
- Limits: files up to 20 MB by default (max 35); Apps Script runs up to 6 minutes per request.

## Online library membership (library/index.html#membership)
- Public form, no sign-in. Saves to the private **Membership** tab (created by `setup()`), e-mails the applicant their application number and notifies `library@moe.gov.ki` (change with the `LIBRARY_EMAIL` script property).
- Needs `Membership.gs` added to the Apps Script project with the other files, then **Deploy → new version**.
- At the counter, staff find the application number in the Membership tab, view the birth certificate, take the fee and fill in `IdentificationNo`, `AmountPaid`, `ReceiptNo_RR`, `PaidDate`, `StaffName` and set `Status` to *Member*.
- Fees: Adult $5.60, Student/Kid $3.40 a year (change in `MEMBERSHIP_FEES` in `Membership.gs` and on the Library page).

## Coming in Phase 2
- Google Sheets reports: archival register export, visitor requests, monthly statistics, digitisation progress, by island/year/category.
- OCR (Google Cloud Document AI) to fill `OcrText`, which the search already includes.
- Moving the database from Sheet tabs to PostgreSQL (Cloud SQL) by replacing `Db.gs`.
