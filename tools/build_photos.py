#!/usr/bin/env python3
"""Download small copies of free photos from Wikimedia Commons, with their credits.
Writes app/photos/*.jpg and app/data/photos.json. Uses macOS `sips` to make JPEGs. Run: python3 tools/build_photos.py
Photos already downloaded are kept; delete one to fetch it again."""
import html, json, os, re, subprocess, tempfile, time, urllib.parse, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app')
UA = {'User-Agent': 'SatFinderPhotoBuilder/1.0 (static file builder)'}
# key: (Commons file, what it shows, catalogue numbers, pattern for catalogue names)
P = {
 'iss': ('The station pictured from the SpaceX Crew Dragon 5 (cropped).jpg', 'The International Space Station', [25544], None),
 'poisk': ('Progress M-MRM2.jpg', 'The Poisk module', [36086], None),
 'nauka': ('Nauka docked to ISS (rotated).jpg', 'The Nauka module, docked to the ISS', [49044], None),
 'tianhe': ('Tianhe core module mockup at CSTM 02.jpg', 'A full-size model of Tianhe, Tiangong’s main module', [48274], None),
 'wentian': ('Wentian lab module rendering.jpg', 'The Wentian lab module (illustration)', [53239], None),
 'mengtian': ('Mengtian lab module rendering.jpg', 'The Mengtian lab module (illustration)', [54216], None),
 'hubble': ('Hubble 2009 close-up.jpg', 'The Hubble Space Telescope', [20580], None),
 'seasat': ('Seasat.jpg', 'Seasat (illustration)', [10967], None),
 'kosmos1867': ('Illustration of Cosmos 1818 and Cosmos 1867.jpg', 'Cosmos 1867 and its twin (illustration)', [18187], None),
 'ers1': ('ERS-1 ESA382541 (cropped).jpg', 'ERS-1 (illustration)', [21574], None),
 'orbview2': ('OrbView-2 Satellite.jpg', 'OrbView-2 (illustration)', [24883], None),
 'terra': ('Terra spacecraft model.png', 'Terra (model)', [25994], None),
 'aqua': ('Aqua spacecraft model.png', 'Aqua (model)', [27424], None),
 'envisat': ('Envisatmod.jpg', 'Envisat (model)', [27386], None),
 'adeos2': ('Adeos2.jpg', 'Midori II (ADEOS-II) (illustration)', [27597], None),
 'alos': ('JAXA advanced land observing satelite.jpg', 'ALOS (Daichi)', [28931], None),
 'alos2': ('Inside JAXA Space Dome 8.jpg', 'A model of ALOS-2, at JAXA’s Space Dome', [39766], None),
 'resursdk': ('Resurs-DK.gif', 'Resurs-DK (illustration)', [29228], None),
 'koronas': ('Coronas-photon.png', 'Koronas-Foton (illustration)', [33504], None),
 'hitomi': ('Astro-h schema.jpg', 'Hitomi (illustration)', [41337], None),
 'hxmt': ('HXMT rendering.jpg', 'Huiyan (illustration)', [42758], None),
 'saocom1a': ('SAOCOM 1A - sala de integración - CEATSA - 072018 -22 0.jpg', 'SAOCOM 1A before launch', [43641], None),
 'saocom1b': ('Saocom1b web desplegado ph DarioRivero.jpg', 'SAOCOM 1B before launch', [46265], None),
 'xrism': ('XRISM 001.png', 'XRISM (illustration)', [57800], None),
 'acs3': ('Advanced Composite Solar Sail System Artist’s Concept 4 (ACS3 SolarSailTurntable right) (cropped).png', 'NASA’s ACS3 solar sail (illustration)', [59588], None),
 'biomass': ("Vue d'artiste du projet de satellite Biomass 2022 Esa Copernicus.jpg", 'Biomass (illustration)', [63772], None),
 'oao': ('Orbiting Astronomical Observatory.jpg', 'An Orbiting Astronomical Observatory (illustration)', [3597], None),
 'copernicus': ('Oao-3.jpg', 'Copernicus (OAO-3)', [6153], None),
 'okeano': ('Ocean-O.jpg', 'Okean-O (illustration)', [25860], None),
 'helios1': ('Helios-1 sat.gif', 'A Helios 1 satellite (illustration)', [25977], None),
 'sert2': ('SERT-2 ion propulsion research satellite artist concept (NASA C-70-2041) 360x450 q75.jpg', 'SERT 2 (illustration)', [4327], None),
 'bluewalker': ('BlueWalker 3 imaged from the ground (ann23034b).jpg', 'BlueWalker 3, the test satellite before these, seen from the ground', [], r'^(SPACEMOBILE|BLUEBIRD|BLUEWALKER)'),
 'starlink': ('Starlink v1.5 satellite California Science Center.jpg', 'A Starlink satellite in a museum', [], r'^STARLINK'),
 'soyuzms': ('Soyuz MS-20 docking (flipped).jpg', 'A Soyuz MS crew capsule', [], r'^SOYUZ'),
 'progress': ('Progress spacecraft.jpg', 'A Progress cargo ship', [], r'^PROGRESS'),
 'crewdragon': ('Iss071e052057.jpg', 'A Dragon capsule at the ISS', [], r'DRAGON'),
 'cygnus': ('Cygnus Enhanced spacecraft.jpg', 'A Cygnus cargo ship (illustration)', [], r'^CYGNUS'),
 'shenzhou': ('Shenzhou spacecraft ground test.png', 'A Shenzhou crew capsule on the ground', [], r'^(SHENZHOU|SZ-)'),
 'tianzhou': ('Tianzhou Cargo Spaceship.jpg', 'A Tianzhou cargo ship', [], r'^TIANZHOU'),
 'vostok': ('Vostok-2M (8A292M) in Korolyov, Moscow Oblast.jpg', 'A Vostok-2M rocket', [], r'^SL-3 R/B'),
 'soyuzu': ('Soyuz TM-31 launch.jpg', 'A Soyuz-U rocket', [], r'^SL-4 R/B'),
 'molniya': ('Molniya launch vehicle - panoramio.jpg', 'A Molniya rocket', [], r'^SL-6 R/B'),
 'kosmos3m': ('Cosmos3M.jpg', 'A Kosmos-3M rocket', [], r'^SL-8 R/B'),
 'proton': ('Proton Zvezda crop.jpg', 'A Proton-K rocket', [], r'^SL-12 R/B'),
 'tsyklon': ('Циклон-3 і 8К99.JPG', 'A Tsyklon-3 rocket on show', [], r'^SL-14 R/B'),
 'zenit': ('Zenit-2 rocket ready for launch.jpg', 'A Zenit-2 rocket', [], r'^SL-16 R/B'),
 'ariane4': ('Ariane42P rocket.png', 'An Ariane 4 rocket', [], r'ARIANE 4\d'),
 'ariane5': ('Ariane 5 with James Webb Space Telescope Prelaunch (51773093465).jpg', 'An Ariane 5 rocket', [], r'^ARIANE 5'),
 'delta2': ("Launch of ARGOS for a Delta II 7920-10, Vandenberg Base's Space Launch Complex 2W, February 23, 1999.jpg", 'A Delta II rocket', [], r'^DELTA 2'),
 'atlascentaur': ('Surveyor 1 launch.jpg', 'An Atlas-Centaur rocket', [], r'^ATLAS CENTAUR'),
 'thoragena': ('Thor Agena B with Discoverer 37 on launch pad (Jan. 13 1962).jpg', 'A Thor-Agena rocket', [], r'^THOR AGENA'),
 'titan4b': ('Titan4B on Launch Complex 40.jpg', 'A Titan IVB rocket', [], r'^TITAN 4B'),
 'h2a': ('H IIA No. F23 with GPM on its way to the launchpad.jpg', 'An H-IIA rocket', [], r'^H-2A'),
 'cz4b': ('HXMT launch 02 (cropped).jpg', 'A Long March 4B rocket', [], r'^CZ-4B'),
 'cz2c': ('CZ-2C rendering (cropped).jpg', 'A Long March 2C rocket (illustration)', [], r'^CZ-2C'),
 'cz8': ('CZ-8 Y1 rendering.jpg', 'A Long March 8 rocket (illustration)', [], r'^CZ-8'),
 'gslv': ('GSLV F16 during Liftoff carrying NISAR.webp', 'A GSLV rocket', [], r'^GSLV'),
}
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read()
strip = lambda s: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s or ''))).strip()

info, names = {}, [v[0] for v in P.values()]
for i in range(0, len(names), 50):
    q = {'action': 'query', 'format': 'json', 'formatversion': '2', 'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'iiurlwidth': '500',
         'iiextmetadatafilter': 'Artist|LicenseShortName|LicenseUrl|Credit', 'titles': '|'.join('File:' + n for n in names[i:i + 50])}
    r = json.loads(get('https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode(q)))
    norm = {x['to']: x['from'] for x in r['query'].get('normalized', [])}
    for p in r['query']['pages']:
        info[norm.get(p['title'], p['title'])[5:]] = p.get('imageinfo', [None])[0]
    time.sleep(1)

out = []
for key, (name, shows, ids, match) in P.items():
    ii = info.get(name)
    m = {k: v.get('value', '') for k, v in (ii or {}).get('extmetadata', {}).items()}
    lic = strip(m.get('LicenseShortName'))
    if not ii or not re.match(r'(?i)(cc|godl|public domain|pd|attribution|gfdl|copyrighted free use)', lic):
        print('SKIPPED', key, '| licence:', lic or 'not on Commons'); continue
    path = os.path.join(ROOT, 'photos', key + '.jpg')
    if not os.path.exists(path):
        with tempfile.TemporaryDirectory() as t:
            src = os.path.join(t, 'src' + os.path.splitext(urllib.parse.urlparse(ii['thumburl']).path)[1].lower())
            open(src, 'wb').write(get(ii['thumburl']))
            subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', '-Z', '500', src, '--out', path], check=True, capture_output=True)
        time.sleep(0.6)
    by = strip(m.get('Artist')) or strip(m.get('Credit')) or 'Unknown'
    out.append({'k': key, 'shows': shows, 'by': by[:80], 'lic': lic, 'page': ii['descriptionurl'], **({'ids': ids} if ids else {}), **({'match': match} if match else {})})
json.dump(out, open(os.path.join(ROOT, 'data', 'photos.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'photos')
