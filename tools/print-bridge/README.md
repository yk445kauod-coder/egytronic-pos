# Print bridge (Wi-Fi and Ethernet printers)

The till can print to a Wi-Fi or Ethernet receipt printer through this small script. It needs Node.js 18 or newer and no other installs.

1. Find the printer's IP address (print a network test from the printer, or check the router).
2. Run the bridge on the same computer as the browser that runs the till:

   ```
   node bridge.mjs --printer 192.168.1.50
   ```

   Options: `--port` (default 8765, the till's default address), `--printer-port` (default 9100), `--origin` (default https://yk445kauod-coder.github.io).
3. In the till, open Admin, Shop settings, and choose "Wi-Fi or Ethernet printer". The bridge address is http://127.0.0.1:8765.

The bridge listens on 127.0.0.1 only, so other computers cannot reach it, and it only answers the till's address. It sends bytes to the one printer it was started for.

Status: not tested on a real printer.
