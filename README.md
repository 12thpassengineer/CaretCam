<h1 align="center">
  <img width="128" alt="" src="./public/app-icons/recordly-256.png" /><br>
  CaretCam
</h1>

CaretCam is a free screen recorder for Windows that zooms in where you **click** and where you **type**. Record your screen, stop, and the video already looks like a polished demo.

**[Download for Windows](https://github.com/12thpassengineer/CaretCam/releases/latest)**

CaretCam is an independent fork of [Recordly](https://github.com/webadderallorg/Recordly) by webadderall and its contributors. Nearly everything in it is their work. It is not made, endorsed or supported by Recordly. If you want accounts, sharing links or support, use [Recordly](https://recordly.dev) itself.

## What is different from Recordly

**Zoom while typing.** Recordly zooms in where you click. CaretCam also zooms in where you type, even if you never touch the mouse: press Windows key + R and start typing, or write in a page that already has the focus. The camera stays on the text, and moves along when the text moves far.

**One list to choose what to record.** Every screen and every open window in one simple list, instead of an overlay across all your monitors. You can still draw an area: the button is under each screen.

**A recording bar that stays out of the way.** The bar is in the taskbar while you record, can be minimized, and does not stay on top of your other windows.

**Exports on your dedicated graphics card.** Laptops with two graphics chips usually run apps on the slower built-in one. CaretCam asks Windows for the dedicated card, for both the preview and the export. You can turn this off under Settings → General to save battery.

**No account.** Everything that runs on your computer is here, including recording, editing, captions, webcam, cursor effects and exports. Four things run on Recordly's own servers and are left out: sign-in with paid plans, sharing links, the online wallpaper search, and error reporting. The built-in wallpapers and your own pictures work as usual.

## Good to know

- CaretCam notes **when** you typed and **where on the screen**. It never stores which keys you pressed. The recording itself does show whatever is on your screen.
- It finds the text cursor in most Windows apps and browsers. Programs that draw their own text without telling Windows about it, such as some games, get no typing zoom. You can always add a zoom by hand.
- Typing zooms work on Windows only.
- The installer is not signed, so Windows may show a "Windows protected your PC" notice. The checksums are in `SHA256SUMS-windows.txt` on the release page.

## Using it at work

You may use CaretCam for paid and business work. The [GNU AGPLv3](./LICENSE.md) puts no limit on what you use the program for, and your videos are yours. If you share a changed version of the program, you must share its source code under the same licence.

## Building it

GitHub builds the Windows app with every change: see [`caretcam.yml`](./.github/workflows/caretcam.yml). To build it yourself, follow the same steps, or read [CONTRIBUTING.md](./CONTRIBUTING.md) from Recordly.

## Licence and credits

GNU AGPLv3, like Recordly. Recordly itself began as a fork of [OpenScreen](https://github.com/siddharthvaddem/openscreen). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for everyone whose work is included. "Recordly" is a [trademark](./TRADEMARKS.md) of its owner and is only used here to say where CaretCam comes from.
