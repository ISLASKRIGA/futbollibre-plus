// ==========================================================================
// Application State & DOM Cache
// ==========================================================================
let MATCH_DATABASE = []; // Loaded dynamically from agenda.json
let currentHlsInstance = null;
let currentActiveStreamUrl = "";
let currentActiveStreamName = "";

const videoElement = document.getElementById("video-player");
const embeddedFrame = document.getElementById("embedded-player");
const playerOverlay = document.getElementById("player-overlay");
const hudInfoChannel = document.querySelector(".hud-channel-name");
const hudResolution = document.querySelector(".hud-resolution");
const accordionContainer = document.getElementById("match-accordion-container");
const currentTimeElement = document.getElementById("current-time");
const liveCountElement = document.getElementById("live-count");
const reloadStreamBtn = document.getElementById("reload-stream-btn");

// Drawer controls
const settingsToggle = document.getElementById("settings-toggle");
const settingsDrawer = document.getElementById("settings-drawer");
const settingsClose = document.getElementById("settings-close");
const customUrlInput = document.getElementById("custom-m3u8-url");
const customNameInput = document.getElementById("custom-channel-name");
const loadCustomStreamBtn = document.getElementById("load-custom-stream");

// ==========================================================================
// Initialization & Data Loading
// ==========================================================================
document.addEventListener("DOMContentLoaded", async () => {

    // Render Icons
    lucide.createIcons();

    // Time Clock widget
    setInterval(updateClock, 1000);
    updateClock();

    // Fetch dynamic matches from agenda.json
    await loadAgendaData();

    // Setup Event Listeners
    setupEventListeners();

    // Parse base64 'r' parameter in URL if present to auto-play stream
    const urlParams = new URLSearchParams(window.location.search);
    const rParam = urlParams.get('r');
    if (rParam) {
        try {
            const decodedUrl = atob(rParam);
            let channelName = "Canal Externo";
            let matchedMatch = null;
            let matchedChannel = null;

            // Search database for the channel to highlight it
            if (MATCH_DATABASE.length > 0) {
                for (const match of MATCH_DATABASE) {
                    const channel = match.channels.find(ch => ch.url.includes(rParam));
                    if (channel) {
                        matchedMatch = match;
                        matchedChannel = channel;
                        channelName = `${match.team1.name} vs ${match.team2.name} - ${channel.name}`;
                        break;
                    }
                }
            }

            if (matchedMatch && matchedChannel) {
                // Expand matching accordion item
                setTimeout(() => {
                    const accordionItems = accordionContainer.querySelectorAll(".accordion-item");
                    accordionItems.forEach(item => {
                        if (parseInt(item.dataset.id) === matchedMatch.id) {
                            item.classList.add("active");
                            const content = item.querySelector(".accordion-content");
                            content.style.maxHeight = content.scrollHeight + "px";
                            
                            // Highlight the matching channel row
                            const rows = content.querySelectorAll(".channel-item");
                            rows.forEach(row => {
                                if (row.getAttribute("data-url") === matchedChannel.url) {
                                    row.classList.add("active");
                                }
                            });
                        }
                    });
                }, 150);
            }

            playStream(decodedUrl, channelName);
        } catch (e) {
            console.error("Error parsing r parameter:", e);
        }
    } else {
        // Load first channel of first match by default
        if (MATCH_DATABASE.length > 0 && MATCH_DATABASE[0].channels.length > 0) {
            const firstMatch = MATCH_DATABASE[0];
            const firstChannel = firstMatch.channels[0];
            // Automatically expand first match
            setTimeout(() => {
                const firstItem = accordionContainer.querySelector(".accordion-item");
                if (firstItem) {
                    firstItem.classList.add("active");
                    const content = firstItem.querySelector(".accordion-content");
                    content.style.maxHeight = content.scrollHeight + "px";
                    // Highlight first channel row
                    const firstRow = content.querySelector(".channel-item");
                    if (firstRow) firstRow.classList.add("active");
                }
                playStream(firstChannel.url, `${firstMatch.team1.name} vs ${firstMatch.team2.name} - ${firstChannel.name}`);
            }, 150);
        }
    }
});

// Fetch agenda database from internet (ESPN API) with fallback to local JSON file
async function loadAgendaData() {
    const agendaSourceEl = document.getElementById("agenda-source");
    
    try {
        // Check localStorage cache first
        const cacheKey = "futbol_libre_agenda_cache";
        const cacheTimeKey = "futbol_libre_agenda_cache_time";
        const cacheTime = localStorage.getItem(cacheTimeKey);
        const cachedData = localStorage.getItem(cacheKey);
        
        // Cache for 2 minutes (120000 ms)
        const CACHE_DURATION = 120000;
        if (cachedData && cacheTime && (Date.now() - parseInt(cacheTime) < CACHE_DURATION)) {
            MATCH_DATABASE = JSON.parse(cachedData);
            if (agendaSourceEl) {
                agendaSourceEl.textContent = "Fuente: ESPN Scoreboard API (Caché)";
            }
            renderMatchAccordion();
            updateLiveCount();
            return;
        }

        // Fetch new data
        const matches = await fetchAllMatches();
        if (matches && matches.length > 0) {
            MATCH_DATABASE = matches;
            localStorage.setItem(cacheKey, JSON.stringify(matches));
            localStorage.setItem(cacheTimeKey, Date.now().toString());
            
            if (agendaSourceEl) {
                agendaSourceEl.textContent = "Fuente: ESPN Scoreboard API (En vivo)";
            }
        } else {
            throw new Error("No se encontraron partidos en la API de ESPN.");
        }
    } catch (error) {
        console.warn("Error al obtener la agenda de ESPN, usando fallback local:", error);
        try {
            const response = await fetch("agenda.json");
            if (!response.ok) throw new Error("No se pudo cargar la agenda local.");
            MATCH_DATABASE = await response.json();
            if (agendaSourceEl) {
                agendaSourceEl.textContent = "Fuente: Base de datos local (agenda.json)";
            }
        } catch (localError) {
            console.error("Error crítico al cargar la agenda local:", localError);
            accordionContainer.innerHTML = `
                <div style="text-align: center; padding: 2rem; color: var(--text-dark);">
                    <i data-lucide="alert-triangle" style="width: 40px; height: 40px; margin-bottom: 0.5rem; color: var(--danger);"></i>
                    <p>Error al cargar la programación de partidos.</p>
                </div>
            `;
            lucide.createIcons();
            return;
        }
    }
    
    renderMatchAccordion();
    updateLiveCount();
}

async function fetchLeagueScoreboard(leagueCode, dateStr) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${leagueCode}/scoreboard?dates=${dateStr}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP error: ${res.status}`);
    return await res.json();
}

async function fetchAllMatches() {
    const LEAGUES = [
        { code: "fifa.world", name: "Copa Mundial" },
        { code: "copa.america", name: "Copa América" },
        { code: "uefa.euro", name: "Eurocopa" },
        { code: "arg.1", name: "Primera División Argentina" },
        { code: "mex.1", name: "Liga MX" },
        { code: "usa.1", name: "MLS" },
        { code: "esp.1", name: "LaLiga España" },
        { code: "eng.1", name: "Premier League" },
        { code: "uefa.champions", name: "Champions League" }
    ];

    const today = new Date();
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);

    const formatDate = (d) => {
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}${mm}${dd}`;
    };

    const dates = [formatDate(today), formatDate(tomorrow)];
    const promises = [];

    for (const league of LEAGUES) {
        for (const date of dates) {
            promises.push(
                fetchLeagueScoreboard(league.code, date)
                    .then(data => ({ league, data }))
                    .catch(err => {
                        console.warn(`Failed to fetch ${league.code} for date ${date}:`, err);
                        return null;
                    })
            );
        }
    }

    const results = await Promise.all(promises);
    return parseESPNResults(results);
}

function parseESPNResults(results) {
    const matches = [];
    const seenEvents = new Set();

    for (const res of results) {
        if (!res || !res.data || !res.data.events) continue;

        const leagueName = res.league.name;
        for (const event of res.data.events) {
            if (seenEvents.has(event.id)) continue;
            seenEvents.add(event.id);

            const competition = event.competitions && event.competitions[0];
            if (!competition) continue;

            const competitors = competition.competitors;
            if (!competitors || competitors.length < 2) continue;

            const home = competitors.find(c => c.homeAway === "home") || competitors[0];
            const away = competitors.find(c => c.homeAway === "away") || competitors[1];

            const state = event.status.type.state;
            let status = "upcoming";
            if (state === "in") {
                status = "live";
            } else if (state === "post") {
                status = "completed";
            }

            // Get live match clock or final status
            let timeStr = "";
            if (status === "live") {
                timeStr = event.status.type.shortDetail || "EN VIVO";
            } else if (status === "completed") {
                timeStr = "Finalizado";
            } else {
                // Upcoming: convert ISO date to local HH:MM format
                const matchDate = new Date(event.date);
                timeStr = matchDate.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
            }

            // Assign channels
            const channels = getChannelsForMatch(res.league.code, event);

            matches.push({
                id: event.id,
                tournament: leagueName,
                status: status,
                time: timeStr,
                sport: "soccer",
                team1: {
                    name: home.team.displayName,
                    logo: home.team.logo || "https://a.espncdn.com/i/teamlogos/countries/500/default.png",
                    score: home.score || 0
                },
                team2: {
                    name: away.team.displayName,
                    logo: away.team.logo || "https://a.espncdn.com/i/teamlogos/countries/500/default.png",
                    score: away.score || 0
                },
                channels: channels,
                dateObj: new Date(event.date) // to sort matches chronologically
            });
        }
    }

    // Sort matches:
    // 1. Live matches first
    // 2. Upcoming matches next (sorted by dateObj ascending)
    // 3. Completed matches last (sorted by dateObj descending)
    matches.sort((a, b) => {
        if (a.status === "live" && b.status !== "live") return -1;
        if (a.status !== "live" && b.status === "live") return 1;

        if (a.status === "upcoming" && b.status === "completed") return -1;
        if (a.status === "completed" && b.status === "upcoming") return 1;

        if (a.status === "upcoming" && b.status === "upcoming") {
            return a.dateObj - b.dateObj;
        }

        if (a.status === "completed" && b.status === "completed") {
            return b.dateObj - a.dateObj; // show recently completed first
        }

        return a.dateObj - b.dateObj;
    });

    return matches;
}

function getChannelsForMatch(leagueCode, event) {
    const channels = [];
    
    // Extracted broadcast names from the ESPN event
    const broadcastNames = [];
    if (event && event.competitions && event.competitions[0] && event.competitions[0].broadcasts) {
        for (const b of event.competitions[0].broadcasts) {
            if (b.names) {
                for (const name of b.names) {
                    broadcastNames.push(name.toLowerCase());
                }
            }
        }
    }

    // Base64 encoded stream URLs
    const directvUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvZHNwb3J0c2FyLnBocA==";
    const directvOp2Url = "?r=aHR0cHM6Ly9sYXRhbXZpZHpzLm9yZy9jYW5hbC5waHA/c3RyZWFtPWRzcG9ydHM=";
    const espn1Url = "?r=aHR0cHM6Ly9mcmlrYS52aXZvbGF0YW16Lm9yZy9lc3BuL3RyYWNrcy12MWExL21vbm8ubTN1OD9pcD0xODkuMjE3Ljg3LjE4JnRva2VuPTQ3MjgwMzA4ZTQ5ZWFjNGM1NTgyYTMwY2VhMGIzOTViNGZiZmNhMmEtYjctMTc4MjE0ODk4NC0xNzgyMDk0OTg0";
    const espnPremiumUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvZXNwbnByZW1pdW0ucGhw";
    const tycSportsUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpzLm9yZy9jYW5hbC5waHA/c3RyZWFtPXR5Y3Nwb3J0cw==";
    const tntSportsUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvdG50c3BvcnRzYXIucGhw";
    const foxSportsUrl = "eventos.html?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvZm94MXVzLnBocA==";
    const telemundoUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpzLm9yZy9jYW5hbC5waHA/c3RyZWFtPXRlbGVtdW5kb3VzYQ==";
    const cazeTvUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvY2F6ZTIucGhw";
    const sportvUrl = "?r=aHR0cHM6Ly9sYXRhbXZpZHpmeS5vcmcvc3BvcnR2YnIucGhw";
    
    // Fallbacks/Others
    const demoHls1 = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

    // Known channel mappings
    const channelPool = [
        {
            keys: ["directv", "dsports", "dtv"],
            channel: { name: "DirecTV Sports HD", quality: "Calidad 1080p", url: directvUrl }
        },
        {
            keys: ["directv", "dsports", "dtv"],
            channel: { name: "DirecTV Sports OP 2", quality: "Calidad 1080p", url: directvOp2Url }
        },
        {
            keys: ["espn 1", "espn1"],
            channel: { name: "ESPN 1 HD", quality: "Calidad 1080p", url: espn1Url }
        },
        {
            keys: ["espn", "disney"],
            channel: { name: "ESPN Premium", quality: "Calidad 1080p", url: espnPremiumUrl }
        },
        {
            keys: ["tyc"],
            channel: { name: "TyC Sports HD", quality: "Calidad 1080p", url: tycSportsUrl }
        },
        {
            keys: ["tnt", "tnt sports"],
            channel: { name: "TNT Sports Premium", quality: "Calidad 1080p", url: tntSportsUrl }
        },
        {
            keys: ["fox", "foxsports"],
            channel: { name: "FOX Sports", quality: "Calidad 720p", url: foxSportsUrl }
        },
        {
            keys: ["telemundo", "tele"],
            channel: { name: "Telemundo", quality: "Calidad Auto", url: telemundoUrl }
        },
        {
            keys: ["cazé", "caze"],
            channel: { name: "CazéTV", quality: "Calidad 1080p", url: cazeTvUrl }
        },
        {
            keys: ["sportv", "globo"],
            channel: { name: "SporTV", quality: "Calidad 1080p", url: sportvUrl }
        },
        {
            keys: ["win", "win sports"],
            channel: { name: "Win Sports+", quality: "Calidad 1080p", url: directvUrl }
        },
        {
            keys: ["tudn", "vix"],
            channel: { name: "TUDN En Vivo", quality: "Calidad 1080p", url: directvUrl }
        }
    ];

    // If we have actual broadcast names, match them!
    if (broadcastNames.length > 0) {
        for (const poolItem of channelPool) {
            // Check if any key is in the broadcastNames
            const isBroadcasting = poolItem.keys.some(key => 
                broadcastNames.some(bName => bName.includes(key))
            );
            if (isBroadcasting) {
                channels.push(poolItem.channel);
            }
        }
    }

    // Ensure DirecTV Sports is always present for major international tournaments (World Cup, Copa América, Eurocopa)
    if (leagueCode === "fifa.world" || leagueCode === "copa.america" || leagueCode === "uefa.euro") {
        const hasDirecTv = channels.some(ch => ch.name.includes("DirecTV Sports"));
        if (!hasDirecTv) {
            channels.unshift(
                { name: "DirecTV Sports HD", quality: "Calidad 1080p", url: directvUrl },
                { name: "DirecTV Sports OP 2", quality: "Calidad 1080p", url: directvOp2Url }
            );
        }
    }

    // Fallback: If no channel matched or broadcasts list is empty, assign default channels based on leagueCode
    if (channels.length === 0) {
        if (leagueCode === "fifa.world" || leagueCode === "copa.america" || leagueCode === "uefa.euro") {
            channels.push(
                { name: "DirecTV Sports HD", quality: "Calidad 1080p", url: directvUrl },
                { name: "DirecTV Sports OP 2", quality: "Calidad 1080p", url: directvOp2Url },
                { name: "TyC Sports HD", quality: "Calidad 1080p", url: tycSportsUrl },
                { name: "ESPN 1 HD", quality: "Calidad 1080p", url: espn1Url },
                { name: "ESPN Premium", quality: "Calidad 720p", url: espnPremiumUrl },
                { name: "FOX Sports", quality: "Calidad 720p", url: foxSportsUrl },
                { name: "Telemundo", quality: "Calidad Auto", url: telemundoUrl },
                { name: "CazéTV", quality: "Calidad 1080p", url: cazeTvUrl },
                { name: "SporTV", quality: "Calidad 1080p", url: sportvUrl }
            );
        } else if (leagueCode === "arg.1") {
            channels.push(
                { name: "TNT Sports Premium", quality: "Calidad 1080p", url: tntSportsUrl },
                { name: "ESPN 1 HD", quality: "Calidad 1080p", url: espn1Url },
                { name: "ESPN Premium", quality: "Calidad 1080p", url: espnPremiumUrl },
                { name: "TyC Sports Play", quality: "Calidad 720p", url: tycSportsUrl }
            );
        } else if (leagueCode === "mex.1") {
            channels.push(
                { name: "TUDN En Vivo", quality: "Calidad 1080p", url: directvUrl },
                { name: "ViX Premium", quality: "Calidad 720p", url: demoHls1 },
                { name: "Fox Sports MX", quality: "Calidad 720p", url: foxSportsUrl }
            );
        } else {
            channels.push(
                { name: "ESPN 1 HD", quality: "Calidad 1080p", url: espn1Url },
                { name: "ESPN Premium", quality: "Calidad 1080p", url: espnPremiumUrl },
                { name: "Fox Sports", quality: "Calidad 720p", url: foxSportsUrl },
                { name: "DirecTV Sports", quality: "Calidad Auto", url: directvUrl },
                { name: "DirecTV Sports OP 2", quality: "Calidad 1080p", url: directvOp2Url },
                { name: "SporTV", quality: "Calidad 1080p", url: sportvUrl }
            );
        }
    }

    return channels;
}

// ==========================================================================
// Clock Widget
// ==========================================================================
function updateClock() {
    const now = new Date();
    const timeString = now.toLocaleTimeString("es-ES", { hour12: false });
    currentTimeElement.textContent = timeString;
}

// ==========================================================================
// Video Player Integration (Hls.js vs IFrame Embed)
// ==========================================================================
function decodeStreamUrl(url) {
    if (url) {
        if (url.startsWith("?r=")) {
            const base64Str = url.substring(3);
            try {
                return atob(base64Str);
            } catch (e) {
                console.error("Error decoding stream URL:", e);
                return url;
            }
        }
        if (url.startsWith("eventos.html?r=")) {
            const base64Str = url.substring(15);
            try {
                return atob(base64Str);
            } catch (e) {
                console.error("Error decoding stream URL:", e);
                return url;
            }
        }
    }
    return url;
}

function isHlsStream(url) {
    return url && url.toLowerCase().includes(".m3u8");
}

function resetHlsPlayer() {
    if (currentHlsInstance) {
        currentHlsInstance.destroy();
        currentHlsInstance = null;
    }
    videoElement.pause();
    videoElement.removeAttribute("src");
    videoElement.load();
}

function showVideoPlayer() {
    embeddedFrame.classList.remove("active");
    embeddedFrame.removeAttribute("src");
    videoElement.classList.remove("hidden");
}

function showEmbeddedPlayer(url) {
    resetHlsPlayer();
    videoElement.classList.add("hidden");
    embeddedFrame.classList.add("active");
    
    // Load external stream directly since Python is no longer used
    embeddedFrame.src = url;
    
    hudResolution.textContent = "Embed";

    const hideOverlay = () => playerOverlay.classList.remove("active");
    embeddedFrame.onload = hideOverlay;
    window.setTimeout(hideOverlay, 1800);
}

function playStream(url, channelName) {
    const decodedUrl = decodeStreamUrl(url);
    currentActiveStreamUrl = url; // Store original URL for reload/refresh
    currentActiveStreamName = channelName;

    // Show spinner overlay while loading new source
    playerOverlay.classList.add("active");
    hudInfoChannel.innerHTML = `<i data-lucide="radio" class="spinning"></i> ${channelName}`;
    lucide.createIcons();

    if (!isHlsStream(decodedUrl)) {
        showEmbeddedPlayer(decodedUrl);
        return;
    }

    showVideoPlayer();
    resetHlsPlayer();

    // HLS.js adaptive player logic
    if (Hls.isSupported()) {
        const hlsConfig = {
            maxMaxBufferLength: 10,
            enableWorker: true,
            lowLatencyMode: true
        };
        currentHlsInstance = new Hls(hlsConfig);
        currentHlsInstance.loadSource(decodedUrl);
        currentHlsInstance.attachMedia(videoElement);

        currentHlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
            playerOverlay.classList.remove("active");
            videoElement.play().catch(err => {
                console.log("Auto-play blocked by browser. User interaction needed.");
            });
            hudResolution.textContent = "Auto (HD)";
        });

        currentHlsInstance.on(Hls.Events.LEVEL_SWITCHED, (event, data) => {
            const level = currentHlsInstance.levels[data.level];
            if (level && level.height) {
                hudResolution.textContent = `${level.height}p`;
            }
        });

        currentHlsInstance.on(Hls.Events.ERROR, (event, data) => {
            if (data.fatal) {
                switch (data.type) {
                    case Hls.ErrorTypes.NETWORK_ERROR:
                        console.error("Fatal network error, trying to recover...");
                        currentHlsInstance.startLoad();
                        break;
                    case Hls.ErrorTypes.MEDIA_ERROR:
                        console.error("Fatal media error, trying to recover...");
                        currentHlsInstance.recoverMediaError();
                        break;
                    default:
                        console.error("Fatal player error. Disabling HLS instance.");
                        playerOverlay.classList.remove("active");
                        hudResolution.textContent = "Error";
                        break;
                }
            }
        });
    } 
    // Fallback for native HLS player (e.g. Safari and Mobile iOS)
    else if (videoElement.canPlayType("application/vnd.apple.mpegurl")) {
        videoElement.src = decodedUrl;
        videoElement.addEventListener("loadedmetadata", () => {
            playerOverlay.classList.remove("active");
            videoElement.play().catch(err => console.log(err));
            hudResolution.textContent = "HD (Nativo)";
        });
        
        videoElement.addEventListener("error", () => {
            playerOverlay.classList.remove("active");
            hudResolution.textContent = "Error";
        });
    } 
    // Absolute fallback
    else {
        playerOverlay.classList.remove("active");
        hudResolution.textContent = "No compatible";
        alert("Tu navegador no soporta streaming HLS (M3U8). Por favor utiliza un navegador moderno como Chrome, Edge o Firefox.");
    }
}

// ==========================================================================
// Dynamic Rendering: Accordion Match Agenda
// ==========================================================================
function renderMatchAccordion() {
    accordionContainer.innerHTML = "";

    MATCH_DATABASE.forEach(match => {
        const accordionItem = document.createElement("div");
        accordionItem.className = "accordion-item";
        accordionItem.dataset.id = match.id;

        // Build channel list items
        let channelListHtml = "";
        match.channels.forEach(ch => {
            channelListHtml += `
                <li class="channel-item" data-url="${ch.url}" data-name="${match.team1.name} vs ${match.team2.name} - ${ch.name}">
                    <div class="channel-left-side">
                        <i data-lucide="play"></i>
                        <span>${ch.name}</span>
                    </div>
                    <span class="channel-quality-badge">${ch.quality}</span>
                </li>
            `;
        });

        const isLiveBadge = match.status === "live" ? `<span style="color: var(--danger); font-weight: bold; font-size: 0.75rem; margin-right: 0.5rem; animation: blink 1.2s infinite;">● EN VIVO</span>` : "";
        const isCompleted = match.status === "completed";

        accordionItem.innerHTML = `
            <button class="accordion-header">
                <div class="match-info-left">
                    <span class="match-time-badge">${match.time}</span>
                    <span class="league-icon" title="${match.tournament}">${match.tournament.substring(0, 2).toUpperCase()}</span>
                    
                    <div class="match-meta-container">
                        <span class="match-tournament-label">${match.tournament}</span>
                        <div class="match-teams-row">
                            <div class="team-display home-team">
                                <img src="${match.team1.logo}" class="team-logo-icon" alt="${match.team1.name}" onerror="this.onerror=null; this.src='https://placehold.co/20x20/1e293b/ffffff?text=${match.team1.name.substring(0,1)}'">
                                <span class="team-name">${match.team1.name}</span>
                            </div>
                            
                            <span class="vs-divider">${match.status === 'live' || isCompleted ? `${match.team1.score} - ${match.team2.score}` : 'vs'}</span>
                            
                            <div class="team-display away-team">
                                <span class="team-name">${match.team2.name}</span>
                                <img src="${match.team2.logo}" class="team-logo-icon" alt="${match.team2.name}" onerror="this.onerror=null; this.src='https://placehold.co/20x20/1e293b/ffffff?text=${match.team2.name.substring(0,1)}'">
                            </div>
                        </div>
                    </div>
                </div>
                <div style="display: flex; align-items: center;">
                    ${isLiveBadge}
                    <i data-lucide="chevron-down" class="accordion-arrow"></i>
                </div>
            </button>
            <div class="accordion-content">
                <ul class="channel-list">
                    ${channelListHtml}
                </ul>
            </div>
        `;

        // Expand/Collapse accordion logic
        const header = accordionItem.querySelector(".accordion-header");
        const content = accordionItem.querySelector(".accordion-content");

        header.addEventListener("click", () => {
            const isCurrentlyActive = accordionItem.classList.contains("active");

            // Close all items
            document.querySelectorAll(".accordion-item").forEach(item => {
                item.classList.remove("active");
                item.querySelector(".accordion-content").style.maxHeight = null;
            });

            // Expand clicked item if it wasn't active
            if (!isCurrentlyActive) {
                accordionItem.classList.add("active");
                content.style.maxHeight = content.scrollHeight + "px";
            }
        });

        // Set channel select event listeners
        const channelItems = accordionItem.querySelectorAll(".channel-item");
        channelItems.forEach(chItem => {
            chItem.addEventListener("click", (e) => {
                e.stopPropagation(); // Prevent accordion toggle on channel click
                
                // Highlight active channel row
                document.querySelectorAll(".channel-item").forEach(el => el.classList.remove("active"));
                chItem.classList.add("active");

                const url = chItem.getAttribute("data-url");
                const name = chItem.getAttribute("data-name");
                playStream(url, name);
            });
        });

        accordionContainer.appendChild(accordionItem);
    });

    lucide.createIcons();
}

function updateLiveCount() {
    const liveCount = MATCH_DATABASE.filter(m => m.status === "live").length;
    liveCountElement.textContent = liveCount;
}

// ==========================================================================
// Setup Interaction and Drawer Event Listeners
// ==========================================================================
function setupEventListeners() {
    // Reload Stream button under player (Screenshot 2 "Recargar Pagina")
    reloadStreamBtn.addEventListener("click", () => {
        if (currentActiveStreamUrl) {
            playStream(currentActiveStreamUrl, currentActiveStreamName);
        } else if (MATCH_DATABASE.length > 0 && MATCH_DATABASE[0].channels.length > 0) {
            const first = MATCH_DATABASE[0];
            playStream(first.channels[0].url, `${first.team1.name} vs ${first.team2.name} - ${first.channels[0].name}`);
        }
    });

    // Settings Toggle (Configurar M3U8)
    if (settingsToggle) {
        settingsToggle.addEventListener("click", (e) => {
            e.preventDefault();
            settingsDrawer.classList.toggle("open");
        });
    }

    // Close Settings
    if (settingsClose) {
        settingsClose.addEventListener("click", () => {
            settingsDrawer.classList.remove("open");
        });
    }

    // Load custom user stream
    if (loadCustomStreamBtn) {
        loadCustomStreamBtn.addEventListener("click", () => {
            const url = customUrlInput.value.trim();
            const name = customNameInput.value.trim() || "Canal Personalizado";

            if (!url) {
                alert("Por favor introduce una URL válida.");
                return;
            }

            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                alert("La URL del stream debe comenzar con http:// o https://");
                return;
            }

            // Add custom signal as a permanent accordion item at the beginning of the list
            const customMatch = {
                id: Date.now(),
                tournament: "Mi Canal Privado",
                status: "live",
                time: "12:00",
                sport: "other",
                team1: { name: name, logo: "📡", score: 0 },
                team2: { name: "Personal", logo: "🖥️", score: 0 },
                channels: [
                    { name: name, quality: "Calidad Auto", url: url }
                ]
            };

            MATCH_DATABASE.unshift(customMatch);
            renderMatchAccordion();
            updateLiveCount();

            // Expand custom item and play it
            setTimeout(() => {
                const firstItem = accordionContainer.querySelector(".accordion-item");
                if (firstItem) {
                    firstItem.classList.add("active");
                    const content = firstItem.querySelector(".accordion-content");
                    content.style.maxHeight = content.scrollHeight + "px";
                    const firstRow = content.querySelector(".channel-item");
                    if (firstRow) firstRow.classList.add("active");
                }
                playStream(url, `Señal Privada: ${name}`);
            }, 150);

            // Clear input and close drawer
            customUrlInput.value = "";
            customNameInput.value = "";
            settingsDrawer.classList.remove("open");
        });
    }

    // Handle Quick Stream Links inside config drawer
    const quickLinks = document.querySelectorAll(".quick-stream-link");
    quickLinks.forEach(link => {
        link.addEventListener("click", (e) => {
            e.preventDefault();
            const url = link.getAttribute("data-url");
            const name = link.getAttribute("data-name");
            
            customUrlInput.value = url;
            customNameInput.value = name;
            
            playStream(url, name);
            settingsDrawer.classList.remove("open");
        });
    });

    // DMCA Modal Controls
    const dmcaToggleLink = document.getElementById("dmca-toggle-link");
    const dmcaModal = document.getElementById("dmca-modal");
    const dmcaCloseBtn = document.getElementById("dmca-close-btn");

    if (dmcaToggleLink && dmcaModal && dmcaCloseBtn) {
        dmcaToggleLink.addEventListener("click", (e) => {
            e.preventDefault();
            dmcaModal.classList.add("open");
        });

        dmcaCloseBtn.addEventListener("click", () => {
            dmcaModal.classList.remove("open");
        });

        // Close modal when clicking outside content
        dmcaModal.addEventListener("click", (e) => {
            if (e.target === dmcaModal) {
                dmcaModal.classList.remove("open");
            }
        });
    }

    // Handle bottom channel cards click
    const catalogCards = document.querySelectorAll(".channel-catalog-section .channel-card");
    catalogCards.forEach(card => {
        card.addEventListener("click", () => {
            const url = card.getAttribute("data-url");
            const name = card.getAttribute("data-name");
            
            playStream(url, name);
            
            // Smooth scroll to video player
            const playerSection = document.querySelector(".player-card");
            if (playerSection) {
                playerSection.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        });
    });
}
