![Gogi Snap icon, bacon on a yellow background with blue crop corners](icons/bacon-128.png)

# Gogi Snap

[ไทย](README.md) / **[English](README.en.md)** / [한국어](README.ko.md)

[![Download ZIP v2.4.0](https://img.shields.io/badge/Download%20ZIP%20v2.4.0-238636?style=for-the-badge&logo=github&logoColor=white)](https://github.com/tj9911/Gogi-Snap/releases/download/v2.4.0/Gogi-Snap-v2.4.0.zip)

A Chrome extension that captures entire web pages. Crop screenshots, add text and highlights, and save them as PNGs or multipage PDFs. Gogi Snap processes images on your device.

Menus and alerts follow Chrome's display language. Gogi Snap supports Thai, English, and Korean, with English as the fallback.

## Editor preview · v2.4.0

![Gogi Snap v2.4.0 editor with English menus and examples of opaque brush strokes, blur, and mosaic](docs/editor-preview-v2.4.0-en.png)

## Install in Chrome on Windows

1. Open [Release v2.4.0](https://github.com/tj9911/Gogi-Snap/releases/tag/v2.4.0) and download `Gogi-Snap-v2.4.0.zip` under **Assets**.
2. Extract the ZIP to a folder you want to keep.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and select the `Gogi-Snap` folder containing `manifest.json`.
5. Open Chrome's **Extensions** menu and pin **Gogi Snap** to keep its bacon icon on the toolbar.

If you previously loaded another version, you can disable it in `chrome://extensions` to keep a single Gogi Snap icon.

## Use Gogi Snap

- Click the bacon icon once. Gogi Snap scrolls through the page, combines the captures, and restores the original scroll position before opening the editor.
- Choose **Crop**, drag to select an area, and click **Apply crop** to preview it.
- Choose **Text**, drag to create a text box, and type. Use **B**, **I**, or **U** for bold, italic, or underlined text. Drag the box to move it or pull a corner to resize the text.
- Set **Text color** and **Box background** independently. Clear **Use box background** for a transparent box.
- Choose **Highlight**, set a color, and drag over the image. Click an existing stroke to change its color. Use **Undo** to reverse an edit.
- Choose **Brush**, set its color and width, then drag to draw an opaque stroke. Brush color is independent of highlight color.
- Choose **Blur** or **Mosaic**, adjust the brush width, and drag over part of the capture. All three tools support **Undo**.
- Click **Save PNG** or **Save PDF** to export the full page or the cropped image. Long screenshots span multiple A4 pages in PDF.

## Capture limits and permissions

Gogi Snap captures pages that scroll in the main browser area. It explains why a capture stops if Chrome restricts the page, the page changes size during capture, or the extension cannot scroll to the end. Images can be up to 32,767 pixels per side and 64 million pixels in total.

Gogi Snap uses Manifest V3 with the `activeTab` and `scripting` permissions. Full-page capture with a sticky header, cropping, color changes, Undo, and PNG/PDF export were tested on Chrome 158 for Windows.

You can also load the source folder containing `manifest.json` directly with **Load unpacked**.
