# Dash — car dashboard for the Fire 7

There are two versions:
- **Dash app (Android, recommended):** shows what your iPhone is playing over AirPlay, with album art and
  play/pause/skip, and puts the car on the map using your iPhone's location. Download `Dash.apk`.
- **Dash web:** the browser version below, with a music player for songs saved on the tablet.

## Dash app (Android)
**Install on the Fire**
1. On the Fire, open Settings → Security & Privacy → Apps from Unknown Sources, and allow Silk Browser.
2. In Silk, open `https://evil-ike.github.io/kindle-carplay/Dash.apk` and install it.
3. Open Dash and allow location.

**In the car**
1. Turn on Personal Hotspot on the iPhone and connect the Fire to it.
2. Pair the Fire with your car stereo over Bluetooth (or use an aux cable), so the music plays through the car.
3. On the iPhone, open Control Center, tap the AirPlay icon on the music tile, and choose **Dash**.
4. For the car's position, make the location Shortcut shown on Dash's Settings screen and run it when you set off.

**How it works:** the iPhone streams to Dash with AirPlay 1 (the same open protocol shairport-sync uses),
which carries the song, artist, album, artwork and progress. Play/pause/skip go back to the phone over
its remote-control service. The Shortcut sends latitude and longitude to `http://<tablet>:8080/loc`.

**Building:** `android/build.sh` builds the APK with Ubuntu's Android SDK packages (no Gradle needed).

## Dash web

A full-screen web app with a clock and date, weather, a music player and maps with spoken directions.
It runs in the Fire's Silk browser and is built for the 1024×600 landscape screen.

## Put it online (needed for location and offline mode)
Browsers only share location and allow offline mode on an `https://` address. GitHub Pages is free:
1. Make a GitHub repository and upload everything in this folder.
2. In the repository, open Settings → Pages, and choose "Deploy from a branch", branch `main`, folder `/ (root)`.
3. After a minute it's live at `https://evil-ike.github.io/kindle-carplay/`.

## Set up the Fire
1. Open the address in Silk, then open the menu and choose **Add to Home Screen**.
2. Allow location when asked, and turn on Location in the Fire's settings.
3. In Dash, open **Settings**, enter your city for weather, and choose 12/24-hour time and miles or km.
4. On the Music screen, tap **Add songs** or **Add folder** and pick music saved on the tablet or SD card.
   Dash keeps the songs, so you only add them once.
5. In the car, connect the Fire to your phone's hotspot for maps, search and weather.

## Good to know
- The Fire 7 has no GPS chip. It works out where it is from nearby Wi-Fi networks, so on the road your position may be rough or missing.
  Search and route planning work either way.
- Map areas you've viewed are saved and still show without internet. Search, directions and weather need internet.
- The app itself loads without internet once you've opened it.
- Services used (free, no account): CARTO/OpenStreetMap map tiles, Nominatim search, the OSRM demo route server, Open-Meteo weather.
  The OSRM and Nominatim servers are meant for light personal use.
