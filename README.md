# NSE Dashboards Suite

All 4 cross-linked Indian equity dashboards hosted on **GitHub Pages** (`$0`) and auto-refreshed twice daily (**Mon–Fri at 8:30 AM IST & 6:30 PM IST**) via **GitHub Actions**:

1. **Multibagger + Dual Camarilla Cockpit** — `multibagger-camarilla-dashboard/index.html`
2. **Annual Camarilla S3 Screener** — `camarilla-annual-screener/index.html`
3. **Monthly Camarilla S3 Screener** — `camarilla-s3-screener/index.html`
4. **Market Intel & News** — `market-intel-dashboard/index.html`

## One-time GitHub Setup
1. Create a **blank Public repository** on GitHub (do **not** initialize with README).
2. Push this folder:
   ```powershell
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main
   ```
3. Enable **GitHub Pages**: Repo **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. Ensure Actions can commit: Repo **Settings → Actions → General → Workflow permissions → Read and write permissions → Save**.

Your live link for any phone/tablet/laptop will be:
`https://<USERNAME>.github.io/<REPO>/`

## Note on Cloud Fetches
Each step in `.github/workflows/refresh.yml` runs with `continue-on-error: true`, so if NSE or Screener.in temporarily blocks a cloud IP, the other dashboards still refresh and publish. You can also trigger an instant refresh anytime via **Actions → Refresh All 4 NSE Dashboards → Run workflow**.

*Research and educational use only — not investment advice.*
