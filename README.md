# govfront_example

Copy and paste this line into Terminal to install dependencies, build the assets, and start the site:

```sh
cd ~/Documents/govfront_example && npm ci && npm run build && npm start
```

Then open [http://localhost:3000](http://localhost:3000) in your browser. Keep Terminal running while viewing the site; press `Ctrl+C` to stop.

Choose **Sign in** in the top right to try a fictional NHS, Civil Service, reviewer, or administrator account. Once signed in, select your username to see your account or sign out. The sign-in pages do not ask for credentials. Use fictional information in submissions.

- NHS and Civil Service contributors can start a report and open their own receipt. The unassigned Civil Service account shows what happens without a collection grant.
- Reviewers can see and filter submissions. The reviewer with export access can also download CSV and JSON. The demo administrator has separate grants to review, export, and delete submissions.
- On Render, each browser session has its own sample submissions. Sign out and choose a different account in the same browser to review the reports you just submitted. Render Free may reset the workspace on restart or redeploy. Local startup still uses the existing local database.

Choose **Collections** to try the original data collection report or the **Service disruption report**, which uses a different set of questions.

Sign in as `admin` and open **Manage collections** to create a draft, add or reorder modules, and preview it. Save the draft before publishing. Use **Manage access** on the collection to give a contributor or reviewer access separately. The collection history shows who published a version, changed access, or archived the collection. A published version stays attached to the drafts and submissions that used it.
