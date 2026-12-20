# Dash — car dashboard for the Fire 7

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
