// Standard: öffentliche BRouter-Instanz (langsam, geteilt). Auf dem eigenen Server wird diese Datei von deploy.sh überschrieben.
window.RP_CONFIG = { brouter: 'https://brouter.de/brouter', concurrency: 2, candidates: 6,
  profiles: { road: ['fastbike', 'fastbike-lowtraffic', 'fastbike-verylowtraffic'], gravel: 'gravel' } };
