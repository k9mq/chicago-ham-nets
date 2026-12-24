# Chicago Area Net Directory Dashboard

Live dashboard of which Chicago-area amateur radio nets are on the air now and which are coming up later today.
Data comes from the *Repeater Nets*, *GMRS Nets* and *VOIP Nets* tabs of the [Chicago Area Net Directory](http://tinyurl.com/chicago-ham-nets) Google Sheet.

**Dashboard author:** Mark Skowronski, K9MQ.

**Data credit:** the Chicago Area Net Directory (CAND) was created in 2011 by Ben Straw, KC9UNS, and is kept up to date by Ben and other contributors. This dashboard is just a different view of their work. To suggest a change to a net listing, email Ben at KC9UNS@gmail.com or see the sheet itself.

- `scripts/update-nets.mjs` downloads the sheet as CSV and writes `public/nets.json` (`node scripts/update-nets.mjs`, no dependencies).
  It also reads the sheet's XLSX export: repeater nets filled red there are flagged "possibly no longer active" on the dashboard.
- `.github/workflows/update-nets.yml` runs that at midnight Chicago time every day and commits the result; Cloudflare Pages redeploys on each push.
- `public/index.html` is the whole front end (static; computes "now" in the America/Chicago timezone in the browser).

## Cloudflare Pages settings

Framework preset: None · Build command: *(empty)* · Build output directory: `public`

## Notes

The sheet has no net durations, so a net counts as "on the air" for 60 minutes (`DURATION` in `index.html`).
Schedules like "2nd & 4th Wednesday" and "1st Thurs (Oct to Feb)" are parsed; anything unparseable is listed in the script's log output and omitted from the dashboard.
