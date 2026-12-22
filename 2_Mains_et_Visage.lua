-- Mains & Visage pour OBS
-- Crée les deux scènes, règle la source caméra et démarre le petit serveur du site.
-- Le dossier du pack est trouvé tout seul : rien à modifier ici.

obs = obslua

local ADRESSE       = "http://127.0.0.1:8777/?obs"
local SOURCE        = "Caméra Mains & Visage (pack)"
local SCENE_JEU     = "Stream caméra main"      -- le site passe en petit quand le nom contient « stream »
local SCENE_CAMERA  = "Caméra plein écran"      -- nom attendu par la bascule à la main
local reglages      = nil

local function info(t)   obs.script_log(obs.LOG_INFO, t) end
local function alerte(t) obs.script_log(obs.LOG_WARNING, t) end

local function demarrer_site()
    local dossier = script_path()
    if package.config:sub(1, 1) ~= "\\" then
        alerte("Démarrage automatique prévu pour Windows : lance Fichiers/serveur.py à la main.")
        return
    end
    if dossier:find("[\128-\255]") then
        alerte("Le chemin du pack contient un accent (" .. dossier .. "). " ..
               "Déplace le dossier, par exemple dans C:\\Mains_et_Visage_OBS, ou lance OBS avec 1_Lancer_OBS.bat.")
        return
    end
    os.execute('start "" /min cmd /c call "' .. dossier:gsub("/", "\\") .. 'Fichiers\\demarrer_site.bat"')
end

-- recharge la page, une fois que le serveur a eu le temps de démarrer
local function recharger()
    obs.remove_current_callback()
    local src = obs.obs_get_source_by_name(SOURCE)
    if src == nil then return end
    local props = obs.obs_source_properties(src)
    if props ~= nil then
        local bouton = obs.obs_properties_get(props, "refreshnocache")
        if bouton ~= nil then obs.obs_property_button_clicked(bouton, src) end
        obs.obs_properties_destroy(props)
    end
    obs.obs_source_release(src)
end

local function adresse()
    local url = ADRESSE .. "&taille=" .. obs.obs_data_get_int(reglages, "taille")
    -- accepte aussi une adresse complète : https://www.twitch.tv/pseudo
    local chaine = obs.obs_data_get_string(reglages, "chaine"):lower()
    chaine = chaine:gsub("%s", ""):gsub("[/?#]+$", ""):gsub("^.*/", ""):gsub("[^a-z0-9_]", "")
    if chaine ~= "" then url = url .. "&chaine=" .. chaine end
    if obs.obs_data_get_bool(reglages, "propre") then url = url .. "&propre" end
    return url
end

local function creer_source()
    local s = obs.obs_data_create()
    obs.obs_data_set_string(s, "url", adresse())
    obs.obs_data_set_int(s, "width", 1920)
    obs.obs_data_set_int(s, "height", 1080)
    obs.obs_data_set_bool(s, "reroute_audio", true)
    obs.obs_data_set_bool(s, "shutdown", false)
    obs.obs_data_set_bool(s, "restart_when_active", false)
    obs.obs_data_set_int(s, "webpage_control_level", 4)   -- « Accès avancé à OBS » : pour changer de scène
    local src = obs.obs_get_source_by_name(SOURCE)
    if src ~= nil then
        obs.obs_source_update(src, s)
    else
        src = obs.obs_source_create("browser_source", SOURCE, s, nil)
    end
    obs.obs_data_release(s)
    return src
end

-- crée la scène si elle n'existe pas ; ne touche à rien d'autre dans une scène existante
local function placer_dans(nom, src)
    local src_scene = obs.obs_get_source_by_name(nom)
    local scene, nouvelle
    if src_scene ~= nil then
        scene = obs.obs_scene_from_source(src_scene)
    else
        scene = obs.obs_scene_create(nom)
        nouvelle = true
    end
    if scene == nil then
        alerte("« " .. nom .. " » existe déjà mais ce n'est pas une scène : renomme-la puis recommence.")
    elseif obs.obs_scene_find_source(scene, SOURCE) == nil then
        local item = obs.obs_scene_add(scene, src)
        local video = obs.obs_video_info()
        obs.obs_get_video_info(video)
        local taille, zero = obs.vec2(), obs.vec2()
        taille.x, taille.y = video.base_width, video.base_height
        zero.x, zero.y = 0, 0
        obs.obs_sceneitem_set_pos(item, zero)
        obs.obs_sceneitem_set_bounds_type(item, obs.OBS_BOUNDS_SCALE_INNER)
        obs.obs_sceneitem_set_bounds(item, taille)
    end
    if nouvelle and scene ~= nil then obs.obs_scene_release(scene) end
    if src_scene ~= nil then obs.obs_source_release(src_scene) end
end

local function creer_scenes()
    demarrer_site()
    local src = creer_source()
    if src == nil then
        alerte("Impossible de créer la source Navigateur dans OBS.")
        return false
    end
    placer_dans(SCENE_JEU, src)
    placer_dans(SCENE_CAMERA, src)
    obs.obs_source_release(src)
    obs.timer_add(recharger, 4000)
    info("Scènes prêtes. Ajoute ta capture de jeu dans « " .. SCENE_JEU .. " », SOUS la caméra dans la liste.")
    return false
end

local function sur_evenement(e)
    if e == obs.OBS_FRONTEND_EVENT_STREAMING_STARTING then demarrer_site() end
end

function script_description()
    return "<b>Mains & Visage</b><br>Pilote ta caméra, ta musique et tes scènes avec les mains.<br><br>" ..
           "1. Remplis les réglages. 2. Clique sur « Créer mes scènes ».<br>" ..
           "Ouvre toujours OBS avec <b>1_Lancer_OBS.bat</b>, sinon la caméra reste noire."
end

function script_properties()
    local p = obs.obs_properties_create()
    obs.obs_properties_add_text(p, "chaine", "Pseudo Twitch (vide = pas de chat)", obs.OBS_TEXT_DEFAULT)
    obs.obs_properties_add_int_slider(p, "taille", "Taille de la petite caméra (%)", 10, 60, 1)
    obs.obs_properties_add_bool(p, "propre", "Cacher l'indicateur de mode")
    obs.obs_properties_add_button(p, "creer", "Créer mes scènes / appliquer les réglages", creer_scenes)
    return p
end

function script_defaults(s)
    obs.obs_data_set_default_int(s, "taille", 26)
end

function script_update(s) reglages = s end

function script_load(s)
    reglages = s
    obs.obs_frontend_add_event_callback(sur_evenement)
end
