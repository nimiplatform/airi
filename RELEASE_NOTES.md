# AIRI for Nimi

## 0.15.13

### Chat and companion controls

- Open Nimi Center from the pet toolbar or the floating chat controls.
- Choose chat and speech models and manage your partner settings.
- Keep what you typed when opening Nimi Center. Chat works without a speech model and explains when a reply contains no visible text.
- Pulling back from a full swipe keeps the conversation actions open when you release past halfway, even if the animation is still catching up.

The macOS package uses an ad hoc signature. It has no Apple Developer ID signature or notarization.

### To contributors

- Desktop builds read the model slots from the app manifest. Chat and voice attachments use the streaming upload API.
- Browser tests use local fixtures for fonts and release data. The test command installs the matching Chromium headless shell.
- Installing the workspace generates VS Code metadata in memory and leaves the extension manifest unchanged.
- Trackpad tests control the idle deadline while Chromium draws each frame. Slower rendering no longer ends a test gesture early.
- Browser tests run one file at a time. The microphone test waits for the browser to open the stream or report an error.

## 0.15.5

This fork uses upstream AIRI 0.15.4. On macOS, the installed app now includes the protected Runtime binding in its required resource directory. Update the local 0.15.4 package through Home to use Nimi chat and voice.
