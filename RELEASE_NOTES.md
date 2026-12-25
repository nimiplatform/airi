# AIRI for Nimi

## 0.15.20

- Publish dual-platform macOS and Windows desktop release via dedicated Apple Silicon build pipeline.

## 0.15.19

### Desktop partners

The More menu shows the Nimi partner on stage. Its speech switch controls AIRI on this device. Choose an AIRI character to leave the partner and return to character chat.

## 0.15.18

### Desktop partners

You can bring back the current partner window from Nimi Home. AIRI keeps the model on stage and lets a spoken reply finish.

## 0.15.17

### Animated GLB partners

GLB characters with a working `jawOpen` shape move their mouths during spoken replies. When speech stops, the mouth returns to the current pose. The rest of the motion continues.

## 0.15.16

### VRM expressions

A paired VRMA can include a smile or an open mouth. During speech, the voice controls the lips. AIRI keeps eye and brow movement when the model can separate it from the mouth. Otherwise a conflicting expression pauses until speech ends.

## 0.15.15

### Desktop partners

- If AIRI loses confirmation when you switch partners, it checks which partner Nimi approved before showing the new one.
- If Nimi cannot confirm that the previous window stopped playing audio, the new partner stays on screen. Automatic speech waits for confirmation.

## 0.15.14

### Desktop partners

- Choose AIRI in Nimi Home to show a partner on your desktop. AIRI opens the same conversation and plays listening motions in VRM scenes with a matching VRMA or in animated GLB files.
- A late window update could leave Home waiting while the character was already visible. AIRI now reports window changes in order.
- A stopped reply keeps its text and a separate status. If a send is uncertain, AIRI checks the original request before sending again.

### To contributors

- This Nimi build includes upstream AIRI 0.16.0. Local macOS builds with certificate discovery turned off use an ad hoc signature. They have no Apple Developer ID signature or notarization.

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
