# Release and moderation checklist

Internal engineering checklist only; it is not a guarantee of acceptance. Confirm current requirements with each platform before submission.

- [ ] Game loads without uncaught errors on supported desktop and mobile browsers.
- [ ] Touch controls, orientation, safe areas, and resizing work correctly.
- [ ] All buttons and navigation controls have working behavior.
- [ ] No placeholder controls are presented as completed features.
- [ ] Ads do not overlap gameplay controls or obscure critical information.
- [ ] Gameplay pauses/resumes correctly around ads and visibility changes.
- [ ] Rewarded ads grant rewards only after verified completion callbacks.
- [ ] Purchases are verified and restored according to platform rules.
- [ ] Network failures, reconnects, and opponent disconnects are handled.
- [ ] User-facing rules, privacy disclosures, and support information match the implementation and platform requirements.
- [ ] No secrets, debug credentials, or internal test data are shipped.
- [ ] Test the exact production build uploaded to the platform.
