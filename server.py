"""EZ Space - SL-84 Hyper Speed Flight Control launcher.
Run:  python3 server.py     then open http://localhost:8080
Other devices on your Wi-Fi (like a tablet) can use the LAN address it prints."""
import http.server, socket, socketserver, os, webbrowser, threading
PORT = 8080
os.chdir(os.path.dirname(os.path.abspath(__file__)))
def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1)); return s.getsockname()[0]
    except Exception:
        return None
    finally:
        s.close()
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):  # always check for newer files, so a tablet never tests an old copy
        self.send_header("Cache-Control", "no-cache"); super().end_headers()
socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(("0.0.0.0", PORT), Quiet) as httpd:
    ip = lan_ip()
    print("\n  EZ SPACE - SL-84 HYPER SPEED is GO for launch!\n")
    print(f"  On this computer:   http://localhost:{PORT}")
    if ip: print(f"  On a tablet/phone:  http://{ip}:{PORT}   (same Wi-Fi)")
    print("\n  Press Ctrl+C to stop.\n")
    threading.Timer(0.8, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()
    try: httpd.serve_forever()
    except KeyboardInterrupt: print("\n  Mission control offline. Bye!")
