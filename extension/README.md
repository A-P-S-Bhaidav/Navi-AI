# Navi AI — Optional Practice Form Helper (Manifest V3 Extension)

This Chromium Manifest V3 extension is **optional** and **excluded from the EY competition build**. It demonstrates scoped, user-approved form assistance against the standalone local fictional River Library practice portal (`http://127.0.0.1:3200`).

## Security & Scope Boundaries

- **No `<all_urls>` access**: Host permissions are restricted strictly to `http://127.0.0.1:3200/*` and `http://127.0.0.1:3000/*`.
- **Excluded user-only steps**: Never reads or fills sign-in credentials, OTP / identity tokens, file uploads, payments, or final legal declarations (`B01`, `B05`, `B12`).
- **Zero speech cost**: Form inspection and field preview never synthesize audio (`COST40`).

## Local Setup (Unpacked Chromium / Chrome)

1. Generate extension icons and verify manifest integrity:
   ```bash
   npm run ext:package
   ```
2. Start the standalone local fictional practice portal:
   ```bash
   npm run portal:practice
   ```
3. Open `chrome://extensions` in Chromium or Google Chrome, enable **Developer mode**, click **Load unpacked**, and select this `extension/` folder.
4. Navigate to `http://127.0.0.1:3200/river-library/signin`, click **Practice sign-in** yourself, then click the Navi AI toolbar icon to open the compact side panel.
