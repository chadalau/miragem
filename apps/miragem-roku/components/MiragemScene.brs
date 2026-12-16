' =====================================================================
' Miragem - canal Roku (SceneGraph)
' Inicio/status, Tweaks (instalar/restaurar via manager), Sistema/
' Diagnostico/Logs, Controle (ECP via /api/remote), Loja e Ajustes.
' =====================================================================

sub init()
    m.defaultManager = "http://192.168.18.76:8090"
    m.defaultStore = "http://192.168.18.150:8800"
    m.defaultLang = "pt"
    m.defaultLaunchId = "dev"
    m.appVersion = "1.0.0"

    m.nav = ["home", "tweaks", "system", "control", "store", "settings"]
    m.navIndex = 0
    m.view = "home"
    m.zone = "nav"
    m.rows = []
    m.visibleRows = []
    m.sel = 0
    m.scroll = 0
    m.maxRowsHome = 4
    m.maxRows = 7

    m.manager = m.defaultManager
    m.storeUrl = m.defaultStore
    m.lang = m.defaultLang
    m.launchId = m.defaultLaunchId
    loadConfig()

    m.statusData = invalid
    m.statusOnline = false
    m.statusLoaded = false
    m.sysinfo = invalid
    m.sysLoaded = false
    m.diag = invalid
    m.diagLoaded = false
    m.diagError = ""
    m.logs = invalid
    m.logsLoaded = false
    m.logsError = ""
    m.storeData = invalid
    m.storeOnline = false
    m.storeLoaded = false
    m.storeError = ""
    m.storeBase = trimSlash(m.storeUrl)
    m.twRepos = []
    m.twReposLoaded = false
    m.twRepoIndex = invalid
    m.repoBase = ""
    m.twStatusLoaded = false
    m.installed = {}
    m.twEngine = false
    m.twYoutube = 0
    m.twLoading = false
    m.modalOpen = false
    m.kbDialog = invalid
    m.kbTarget = ""
    m.reqSeq = 0
    m.reqQueue = []
    m.reqPending = false
    m.curReq = invalid
    m.pumpTicks = 0
    m.reqStartedAt = 0
    m.toastTicks = 0

    setupStrings()

    m.root = m.top.findNode("root")
    res = m.top.currentDesignResolution
    print "MIRAGEM: design resolution = "; res
    if res <> invalid and res.width > 0 and res.height > 0 then
        sx = res.width / 1920.0
        sy = res.height / 1080.0
        s = sx
        if sy < s then s = sy
        m.root.scale = [s, s]
        m.root.scaleRotateCenter = [0, 0]
        if res.width <= 1280 then
            m.top.findNode("bg").uri = "pkg:/images/bg_hd.png"
        end if
    end if

    vt = m.top.findNode("viewTitle")
    vt.scale = [1.32, 1.32]
    vt.scaleRotateCenter = [0, 0]
    mt = m.top.findNode("modalTitle")
    mt.scale = [1.18, 1.18]
    mt.scaleRotateCenter = [0, 0]

    m.task = m.top.findNode("task")
    m.task.observeField("payload", "onTaskPayload")

    m.clockTimer = CreateObject("roSGNode", "Timer")
    m.clockTimer.duration = 20
    m.clockTimer.repeat = true
    m.clockTimer.observeField("fire", "onClockTick")
    m.clockTimer.control = "start"
    m.top.appendChild(m.clockTimer)

    m.pollTimer = CreateObject("roSGNode", "Timer")
    m.pollTimer.duration = 0.4
    m.pollTimer.repeat = true
    m.pollTimer.observeField("fire", "onPollTick")
    m.pollTimer.control = "start"
    m.top.appendChild(m.pollTimer)

    m.tvIp = getTvIp()
    print "MIRAGEM: init manager="; m.manager; " store="; m.storeUrl; " lang="; m.lang

    showView("home")
    updateFocusVisual()
    m.top.setFocus(true)
end sub

' ---------------------------------------------------------------- config

sub loadConfig()
    cfg = {}
    raw = ReadAsciiFile("pkg:/config.json")
    if raw <> invalid and raw <> "" then
        j = parseJson(raw)
        if j <> invalid then cfg = j
    end if
    if getStr(cfg, "manager") <> "" then m.manager = getStr(cfg, "manager")
    if getStr(cfg, "store") <> "" then m.storeUrl = getStr(cfg, "store")
    if getStr(cfg, "lang") <> "" then m.lang = LCase(getStr(cfg, "lang"))
    if getStr(cfg, "launchId") <> "" then m.launchId = getStr(cfg, "launchId")

    sec = CreateObject("roRegistrySection", "Miragem")
    if sec <> invalid then
        v = sec.Read("manager")
        if v <> invalid and v <> "" then m.manager = v
        v = sec.Read("store")
        if v <> invalid and v <> "" then m.storeUrl = v
        v = sec.Read("lang")
        if v <> invalid and v <> "" then m.lang = LCase(v)
        v = sec.Read("launchId")
        if v <> invalid and v <> "" then m.launchId = v
    end if
    m.manager = trimSlash(m.manager)
    m.storeUrl = trimSlash(m.storeUrl)
    if m.lang <> "en" and m.lang <> "pt" then m.lang = "pt"
end sub

sub saveConfig()
    sec = CreateObject("roRegistrySection", "Miragem")
    if sec <> invalid then
        sec.Write("manager", m.manager)
        sec.Write("store", m.storeUrl)
        sec.Write("lang", m.lang)
        sec.Write("launchId", m.launchId)
        sec.Flush()
    end if
end sub

' ---------------------------------------------------------------- strings

sub setupStrings()
    m.str = {
        pt: {
            nav_home: "Início", nav_tweaks: "Tweaks", nav_system: "Sistema",
            nav_control: "Controle", nav_store: "Loja", nav_settings: "Ajustes",
            eyebrow: "MIRAGEM · CANAL ROKU",
            home_title: "Sua TV, outras possibilidades.",
            home_sub: "Root, tweaks, diagnóstico e controle em um só app.",
            tweaks_title: "Tweaks",
            tweaks_sub: "Loja local de tweaks: instale ou restaure pelo gerenciador da TV.",
            system_title: "Sistema",
            system_sub: "Informações da TV, diagnóstico e logs do gerenciador.",
            logs_title: "Logs",
            logs_sub: "Últimas linhas dos logs disponíveis no gerenciador.",
            control_title: "Controle",
            control_sub: "Envie teclas ECP e comandos pela API do gerenciador.",
            store_title: "Loja",
            store_sub: "Catálogo do repositório de tweaks configurado.",
            settings_title: "Ajustes",
            settings_sub: "Endereços do manager e da loja, idioma e app padrão.",
            on: "Ativo", off: "Desligado", offline: "Offline", online: "Online",
            loading: "Carregando…",
            tile_root: "ROOT", tile_superroot: "SUPERROOT", tile_shell: "SHELL 2222 · DEV", tile_store: "LOJA",
            refresh: "Atualizar", open: "Abrir", install: "Instalar", restore: "Restaurar",
            view: "Ver", send: "Enviar", edit: "Editar", test: "Testar", reset: "Restaurar",
            retry: "Tentar",
            home_refresh: "Atualizar status",
            home_tweaks: "Tweaks", home_system: "Sistema e diagnóstico",
            home_control: "Controle remoto", home_store: "Loja de tweaks",
            manager_online: "Manager online",
            manager_offline: "Manager offline",
            manager_offline_sub: "Sem resposta do manager. A loja ainda pode ser usada; instalar tweaks exige o manager.",
            logging: "Carregando…",
            tw_refresh: "Atualizar lista e status",
            store_refresh: "Atualizar loja",
            tw_offline: "Manager offline: veja a loja, mas instalar/restaurar exige o manager.",
            tw_store_fail: "Loja offline ou inacessível",
            tw_status: "Status de instalação indisponível",
            sys_refresh: "Atualizar sistema e diagnóstico",
            sys_logs: "Abrir logs (miragemd · home-lite · dmesg)",
            sys_summary: "Resumo do diagnóstico",
            sys_info_sys: "Sistema",
            sys_info_mem: "Memória e disco",
            sys_info_root: "Root e Superroot",
            sys_info_net: "Rede, DNS e tweaks",
            logs_refresh: "Atualizar logs",
            log_view: "Ver",
            ctrl_home: "Home", ctrl_back: "Voltar", ctrl_up: "Cima", ctrl_down: "Baixo",
            ctrl_left: "Esquerda", ctrl_right: "Direita", ctrl_ok: "OK",
            ctrl_play: "Play/Pause", ctrl_power: "Power", ctrl_volup: "Volume +",
            ctrl_voldown: "Volume −", ctrl_mute: "Mudo", ctrl_info: "Info",
            ctrl_replay: "Replay", ctrl_fwd: "Avançar", ctrl_rev: "Retroceder",
            ctrl_reload: "Recarregar Home",
            ctrl_query: "Consultar app ativo (active-app)",
            ctrl_launch: "Abrir app por ID",
            ctrl_setid: "Definir ID do app…",
            set_manager: "Manager (TV)", set_store: "Loja de tweaks",
            set_lang: "Idioma / Language", set_launchid: "ID do app para abrir",
            set_test: "Testar conexões", set_reset: "Restaurar endereços padrão",
            set_info: "Configuração",
            kb_hint: "Digite o valor e escolha OK", kb_ok: "OK", kb_cancel: "Cancelar",
            modal_hint: "OK ou Back para fechar",
            run_ok: "Tweak concluído", run_fail: "Falha no tweak",
            ctrl_fail: "Falha no controle", ctrl_query_title: "App ativo",
            toast_sent: "Comando enviado", toast_launch: "Abrindo app ",
            toast_refresh: "Atualizando…", toast_saved: "Configuração salva",
            toast_tw_start: "Baixando script…", toast_tw_run: "Executando ",
            toast_offline: "Manager offline", toast_reset: "Endereços padrão restaurados",
            toast_test: "Testando conexões…",
            hint_nav: "↑↓ menu · → ou OK entrar · Replay atualizar · Back voltar/sair",
            hint_content: "↑↓ rolar · OK selecionar · ← menu · Back voltar · Replay atualizar",
            hint_modal: "OK ou Back para fechar",
            nav_foot: "miragem 1.0.0" + Chr(10) + "SceneGraph · Roku OS" + Chr(10) + "manager:" + Chr(10),
            no_internet: "sem conexão",
            experimental: "EXPERIMENTAL"
        },
        en: {
            nav_home: "Home", nav_tweaks: "Tweaks", nav_system: "System",
            nav_control: "Control", nav_store: "Store", nav_settings: "Settings",
            eyebrow: "MIRAGEM · ROKU CHANNEL",
            home_title: "Your TV, other possibilities.",
            home_sub: "Root, tweaks, diagnostics and remote control in one app.",
            tweaks_title: "Tweaks",
            tweaks_sub: "Local tweak store: install or restore through the TV manager.",
            system_title: "System",
            system_sub: "TV information, diagnostics and manager logs.",
            logs_title: "Logs",
            logs_sub: "Latest lines from logs available on the manager.",
            control_title: "Control",
            control_sub: "Send ECP keys and commands through the manager API.",
            store_title: "Store",
            store_sub: "Catalog from the configured tweak repository.",
            settings_title: "Settings",
            settings_sub: "Manager and store addresses, language and default app.",
            on: "Active", off: "Off", offline: "Offline", online: "Online",
            loading: "Loading…",
            tile_root: "ROOT", tile_superroot: "SUPERROOT", tile_shell: "SHELL 2222 · DEV", tile_store: "STORE",
            refresh: "Refresh", open: "Open", install: "Install", restore: "Restore",
            view: "View", send: "Send", edit: "Edit", test: "Test", reset: "Reset",
            retry: "Retry",
            home_refresh: "Refresh status",
            home_tweaks: "Tweaks", home_system: "System & diagnostics",
            home_control: "Remote control", home_store: "Tweak store",
            manager_online: "Manager online",
            manager_offline: "Manager offline",
            manager_offline_sub: "No response from manager. The store can still be browsed; installing tweaks requires the manager.",
            logging: "Loading…",
            tw_refresh: "Refresh list and status",
            store_refresh: "Refresh store",
            tw_offline: "Manager offline: you can browse the store, but install/restore requires the manager.",
            tw_store_fail: "Store offline or unreachable",
            tw_status: "Install status unavailable",
            sys_refresh: "Refresh system and diagnostics",
            sys_logs: "Open logs (miragemd · home-lite · dmesg)",
            sys_summary: "Diagnostics summary",
            sys_info_sys: "System",
            sys_info_mem: "Memory and disk",
            sys_info_root: "Root and Superroot",
            sys_info_net: "Network, DNS and tweaks",
            logs_refresh: "Refresh logs",
            log_view: "View",
            ctrl_home: "Home", ctrl_back: "Back", ctrl_up: "Up", ctrl_down: "Down",
            ctrl_left: "Left", ctrl_right: "Right", ctrl_ok: "OK",
            ctrl_play: "Play/Pause", ctrl_power: "Power", ctrl_volup: "Volume +",
            ctrl_voldown: "Volume −", ctrl_mute: "Mute", ctrl_info: "Info",
            ctrl_replay: "Replay", ctrl_fwd: "Fast Forward", ctrl_rev: "Rewind",
            ctrl_reload: "Reload Home",
            ctrl_query: "Query active app (active-app)",
            ctrl_launch: "Launch app by ID",
            ctrl_setid: "Set app ID…",
            set_manager: "Manager (TV)", set_store: "Tweak store",
            set_lang: "Idioma / Language", set_launchid: "App ID to launch",
            set_test: "Test connections", set_reset: "Restore default addresses",
            set_info: "Configuration",
            kb_hint: "Type the value and choose OK", kb_ok: "OK", kb_cancel: "Cancel",
            modal_hint: "OK or Back to close",
            run_ok: "Tweak finished", run_fail: "Tweak failed",
            ctrl_fail: "Remote failed", ctrl_query_title: "Active app",
            toast_sent: "Command sent", toast_launch: "Launching app ",
            toast_refresh: "Refreshing…", toast_saved: "Settings saved",
            toast_tw_start: "Downloading script…", toast_tw_run: "Running ",
            toast_offline: "Manager offline", toast_reset: "Default addresses restored",
            toast_test: "Testing connections…",
            hint_nav: "↑↓ menu · → or OK enter · Replay refresh · Back back/exit",
            hint_content: "↑↓ scroll · OK select · ← menu · Back back · Replay refresh",
            hint_modal: "OK or Back to close",
            nav_foot: "miragem 1.0.0" + Chr(10) + "SceneGraph · Roku OS" + Chr(10) + "manager:" + Chr(10),
            no_internet: "no connection",
            experimental: "EXPERIMENTAL"
        }
    }
end sub

function T(k as String) as String
    d = m.str[m.lang]
    if d <> invalid and d.DoesExist(k) then return d[k]
    d = m.str["pt"]
    if d <> invalid and d.DoesExist(k) then return d[k]
    return k
end function

function tr(k as String) as String
    return T(k)
end function

sub toggleLang()
    if m.lang = "pt" then
        m.lang = "en"
    else
        m.lang = "pt"
    end if
    saveConfig()
    showToast(T("toast_saved"))
end sub

' ---------------------------------------------------------------- helpers

function parseJson(txt as String) as Object
    if txt = invalid or txt = "" then return invalid
    return ParseJSON(txt)
end function

function getStr(o as Object, k as String) as String
    if o = invalid then return ""
    if type(o) <> "roAssociativeArray" then return ""
    if not o.DoesExist(k) then return ""
    v = o[k]
    if v = invalid then return ""
    return v
end function

function getInt(o as Object, k as String) as Integer
    if o = invalid or type(o) <> "roAssociativeArray" then return 0
    if not o.DoesExist(k) then return 0
    v = o[k]
    if v = invalid then return 0
    return Int(v)
end function

function truthy(v as Dynamic) as Boolean
    if v = true or v = 1 then return true
    if type(v) = "String" then
        s = LCase(v)
        if s = "true" or s = "1" then return true
    end if
    return false
end function

function jsonFlag(o as Object, k as String) as Boolean
    if o = invalid or type(o) <> "roAssociativeArray" then return false
    if not o.DoesExist(k) then return false
    return truthy(o[k])
end function

function trimSlash(u as String) as String
    s = u
    while Len(s) > 0 and Mid(s, Len(s), 1) = "/"
        s = Left(s, Len(s) - 1)
    end while
    return s
end function

function TrimStr(s as String) as String
    r = s
    while Len(r) > 0 and (Left(r, 1) = " " or Left(r, 1) = Chr(9) or Left(r, 1) = Chr(10) or Left(r, 1) = Chr(13))
        r = Mid(r, 2)
    end while
    while Len(r) > 0 and (Right(r, 1) = " " or Right(r, 1) = Chr(9) or Right(r, 1) = Chr(10) or Right(r, 1) = Chr(13))
        r = Left(r, Len(r) - 1)
    end while
    return r
end function

function hostOf(u as String) as String
    s = u
    p = Instr(1, s, "://")
    if p > 0 then s = Mid(s, p + 3)
    p = Instr(1, s, "/")
    if p > 0 then s = Left(s, p - 1)
    return s
end function

function dirOf(u as String) as String
    s = trimSlash(u)
    lastSlash = 0
    startIdx = 1
    while true
        p = Instr(startIdx, s, "/")
        if p = 0 then exit while
        lastSlash = p
        startIdx = p + 1
    end while
    if lastSlash <= 8 then return s
    return Mid(s, 1, lastSlash - 1)
end function

function clip(s as String, n as Integer) as String
    if s = invalid then return ""
    if Len(s) <= n then return s
    return Left(s, n) + "…"
end function

function tailText(s as String, n as Integer) as String
    if s = invalid then return ""
    if Len(s) <= n then return s
    return "…" + Right(s, n)
end function

function fmtUptime(sec as Integer) as String
    s = Int(sec)
    if s <= 0 then return "—"
    d = Int(s / 86400)
    h = Int((s mod 86400) / 3600)
    mi = Int((s mod 3600) / 60)
    out = ""
    if d > 0 then out = out + Str(d).Trim() + "d "
    if h > 0 or d > 0 then out = out + Str(h).Trim() + "h "
    out = out + Str(mi).Trim() + "min"
    return out
end function

function fmtMB(kb as Integer) as String
    mb = Int(kb / 1024)
    return Str(mb).Trim() + " MB"
end function

function b64Encode(s as String) as String
    ba = CreateObject("roByteArray")
    ba.FromAsciiString(s)
    return ba.ToBase64String()
end function

function urlEncode(s as String) as String
    out = ""
    ba = CreateObject("roByteArray")
    ba.FromAsciiString(s)
    for i = 0 to ba.Count() - 1
        b = ba[i]
        if b < 0 then b = b + 256
        ok = false
        if b >= 48 and b <= 57 then ok = true
        if b >= 65 and b <= 90 then ok = true
        if b >= 97 and b <= 122 then ok = true
        if b = 45 or b = 46 or b = 95 or b = 126 then ok = true
        if ok then
            out = out + Chr(b)
        else
            h = UCase(StrI(b, 16))
            if Len(h) < 2 then h = "0" + h
            out = out + "%" + h
        end if
    end for
    return out
end function

function getTvIp() as String
    ip = ""
    di = CreateObject("roDeviceInfo")
    if di <> invalid then
        addrs = di.GetIPAddrs()
        if addrs <> invalid then
            for each k in addrs
                v = addrs[k]
                if ip = "" and v <> invalid and v <> "127.0.0.1" and Instr(1, v, ":") = 0 then
                    ip = v
                end if
            end for
        end if
    end if
    if ip = "" then ip = hostOf(m.manager)
    return ip
end function

' ---------------------------------------------------------------- http queue

function addCacheBust(url as String) as String
    ts = Str(CreateObject("roDateTime").AsSeconds()).Trim()
    if Instr(1, url, "?") > 0 then return url + "&_=" + ts
    return url + "?_=" + ts
end function

function isManagerTag(tag as String) as Boolean
    if tag = "status" or tag = "sysinfo" or tag = "diag" or tag = "logs" then return true
    if tag = "twstatus" or tag = "twrepos" or tag = "tweakrun" or tag = "remote" then return true
    return false
end function

sub queueReq(url as String, method as String, body as String, tag as String, extra)
    if url = invalid or url = "" then return
    if UCase(method) = "GET" then url = addCacheBust(url)
    m.reqSeq = m.reqSeq + 1
    req = {
        id: Str(m.reqSeq).Trim(),
        url: url,
        method: UCase(method),
        body: body,
        tag: tag,
        extra: extra
    }
    m.reqQueue.Push(req)
    pumpQueue()
end sub

sub pumpQueue()
    if m.reqPending then return
    if m.pumpTicks > 0 then return
    if m.reqQueue.Count() = 0 then return
    req = m.reqQueue.Shift()
    m.reqPending = true
    m.curReq = req
    m.task.reqId = req.id
    m.task.url = req.url
    m.task.method = req.method
    m.task.body = req.body
    m.reqStartedAt = CreateObject("roDateTime").AsSeconds()
    m.task.control = "RUN"
end sub

sub onTaskPayload()
    handleTaskResult()
end sub

sub handleTaskResult()
    if not m.reqPending then return
    req = m.curReq
    if req = invalid then return
    res = m.task.payload
    if res = invalid then return
    if res.reqId <> req.id then return
    m.reqPending = false
    m.curReq = invalid
    m.pumpTicks = 3
    processResponse(req, res)
end sub

sub onClockTick()
    updateHeader()
end sub

sub onPollTick()
    if m.toastTicks > 0 then
        m.toastTicks = m.toastTicks - 1
        if m.toastTicks = 0 then hideToast()
    end if
    if m.reqPending then
        sec = CreateObject("roDateTime").AsSeconds()
        if sec - m.reqStartedAt > 14 then
            req = m.curReq
            if req <> invalid then
                m.reqPending = false
                m.curReq = invalid
                m.pumpTicks = 3
                res = { reqId: req.id, ok: false, status: 0, body: "", error: "timeout (app)", url: req.url }
                processResponse(req, res)
            end if
        end if
    else
        handleTaskResult()
    end if
    if m.pumpTicks > 0 then
        m.pumpTicks = m.pumpTicks - 1
        if m.pumpTicks = 0 then pumpQueue()
    end if
end sub

sub processResponse(req as Object, res as Object)
    tag = req.tag
    if isManagerTag(tag) then
        if res.status > 0 then
            m.statusOnline = true
        else
            m.statusOnline = false
        end if
    end if

    if tag = "status" then
        m.statusLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                m.statusData = j
                m.statusOnline = true
            end if
        else
            m.statusData = invalid
            if res.status <= 0 then m.statusOnline = false
        end if

    else if tag = "sysinfo" then
        m.sysLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then m.sysinfo = j
        end if

    else if tag = "diag" then
        m.diagLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                m.diag = j
                m.diagError = ""
            else
                m.diagError = "JSON invalido"
            end if
        else
            m.diag = invalid
            m.diagError = res.error
        end if

    else if tag = "logs" then
        m.logsLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                m.logs = j
                m.logsError = ""
            else
                m.logsError = "JSON invalido"
            end if
        else
            m.logs = invalid
            m.logsError = res.error
        end if

    else if tag = "twstatus" then
        m.twStatusLoaded = true
        m.installed = {}
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and j.installed <> invalid then
                for each it in j.installed
                    tid = getStr(it, "id")
                    if tid <> "" then m.installed[tid] = true
                end for
            end if
            if j <> invalid then
                m.twEngine = jsonFlag(j, "engine")
                m.twYoutube = getInt(j, "youtube")
            end if
        end if

    else if tag = "twrepos" then
        m.twReposLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and j.repos <> invalid then m.twRepos = j.repos
        end if
        if m.storeLoaded and not m.storeOnline then queueFallbackRepo()

    else if tag = "store" then
        m.storeLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                m.storeData = j
                m.storeOnline = true
                m.storeError = ""
                m.storeBase = trimSlash(m.storeUrl)
            else
                m.storeData = invalid
                m.storeOnline = false
                m.storeError = "JSON invalido"
            end if
        else
            m.storeData = invalid
            m.storeOnline = false
            m.storeError = res.error
            queueFallbackRepo()
        end if

    else if tag = "repoindex" then
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                m.twRepoIndex = j
                if req.extra <> invalid then m.repoBase = getStr(req.extra, "base")
            end if
        end if

    else if tag = "tweakscript" then
        if res.ok then
            ex = req.extra
            if ex <> invalid then
                b64 = b64Encode(res.body)
                form = "id=" + urlEncode(getStr(ex, "id")) + "&kind=" + urlEncode(getStr(ex, "kind")) + "&script=" + urlEncode(b64)
                showToast(T("toast_tw_run") + getStr(ex, "name") + "…")
                queueReq(m.manager + "/api/tweaks/run", "POST", form, "tweakrun", {
                    id: getStr(ex, "id"),
                    kind: getStr(ex, "kind"),
                    name: getStr(ex, "name")
                })
            end if
        else
            body = T("run_fail") + Chr(10) + req.url + Chr(10) + res.error
            if res.body <> "" then body = body + Chr(10) + clip(res.body, 800)
            showModal(T("run_fail"), body, T("modal_hint"))
        end if

    else if tag = "tweakrun" then
        ok = false
        out = ""
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                ok = jsonFlag(j, "ok")
                out = getStr(j, "output")
                if out = "" then out = getStr(j, "msg")
            end if
        else
            out = res.error
            if res.body <> "" then out = out + Chr(10) + clip(res.body, 1200)
        end if
        if ok then
            if out = "" then out = "(sem saída)"
            showModal(T("run_ok"), tailText(out, 3600), T("modal_hint"))
        else
            if out = "" then out = "(sem detalhes)"
            showModal(T("run_fail"), tailText(out, 3600), T("modal_hint"))
        end if
        m.twStatusLoaded = false
        queueReq(m.manager + "/api/tweaks/status", "GET", "", "twstatus", invalid)
        m.sysLoaded = false
        queueReq(m.manager + "/api/sysinfo", "GET", "", "sysinfo", invalid)

    else if tag = "remote" then
        act = ""
        if req.extra <> invalid then act = getStr(req.extra, "action")
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and jsonFlag(j, "ok") then
                out = getStr(j, "output")
                if act = "query" then
                    if out = "" then out = "(vazio)"
                    showModal(T("ctrl_query_title"), tailText(out, 3000), T("modal_hint"))
                else if act = "launch" then
                    id = getStr(req.extra, "id")
                    showToast(T("toast_launch") + id + "…")
                else
                    showToast(T("toast_sent"))
                end if
            else
                msg = ""
                if j <> invalid then
                    msg = getStr(j, "output")
                    if msg = "" then msg = getStr(j, "msg")
                end if
                if msg = "" then msg = res.error
                if msg = "" then msg = res.body
                showModal(T("ctrl_fail"), clip(msg, 2000), T("modal_hint"))
            end if
        else
            msg = res.error
            if res.body <> "" then msg = msg + Chr(10) + clip(res.body, 1200)
            showModal(T("ctrl_fail"), msg, T("modal_hint"))
        end if
    end if

    refreshView()
end sub

' ---------------------------------------------------------------- loaders

sub queueFallbackRepo()
    if m.storeOnline then return
    if m.twRepoIndex <> invalid then return
    if m.twFallbackTried then return
    if m.twRepos = invalid then return
    m.twFallbackTried = true
    storeIdx = trimSlash(m.storeUrl) + "/index.json"
    for each r in m.twRepos
        if m.twRepoIndex = invalid and jsonFlag(r, "enabled") then
            u = getStr(r, "url")
            if u <> "" and u <> storeIdx then
                print "MIRAGEM: loja direta falhou; tentando repo "; u
                queueReq(u, "GET", "", "repoindex", { base: dirOf(u) })
            end if
        end if
    end for
end sub

sub loadHome(force as Boolean)
    if force or not m.statusLoaded then
        m.statusLoaded = true
        queueReq(m.manager + "/api/status", "GET", "", "status", invalid)
    end if
    if force or not m.sysLoaded then
        m.sysLoaded = true
        queueReq(m.manager + "/api/sysinfo", "GET", "", "sysinfo", invalid)
    end if
    if force or not m.storeLoaded then
        m.storeLoaded = true
        m.twFallbackTried = false
        queueReq(m.storeUrl + "/index.json", "GET", "", "store", invalid)
    end if
    if force then showToast(T("toast_refresh"))
end sub

sub loadTweaks(force as Boolean)
    if force then
        m.twStatusLoaded = false
        m.twReposLoaded = false
        m.storeLoaded = false
        m.twFallbackTried = false
        m.twRepoIndex = invalid
        showToast(T("toast_refresh"))
    end if
    if not m.twStatusLoaded then
        m.twStatusLoaded = true
        queueReq(m.manager + "/api/tweaks/status", "GET", "", "twstatus", invalid)
    end if
    if not m.twReposLoaded then
        m.twReposLoaded = true
        queueReq(m.manager + "/api/tweaks/repos", "GET", "", "twrepos", invalid)
    end if
    if not m.storeLoaded then
        m.storeLoaded = true
        queueReq(m.storeUrl + "/index.json", "GET", "", "store", invalid)
    end if
end sub

sub loadStore(force as Boolean)
    if force then
        m.storeLoaded = false
        m.twFallbackTried = false
        showToast(T("toast_refresh"))
    end if
    if not m.storeLoaded then
        m.storeLoaded = true
        queueReq(m.storeUrl + "/index.json", "GET", "", "store", invalid)
    end if
end sub

sub loadSystem(force as Boolean)
    if force then
        m.sysLoaded = false
        m.diagLoaded = false
        showToast(T("toast_refresh"))
    end if
    if not m.sysLoaded then
        m.sysLoaded = true
        queueReq(m.manager + "/api/sysinfo", "GET", "", "sysinfo", invalid)
    end if
    if not m.diagLoaded then
        m.diagLoaded = true
        queueReq(m.manager + "/api/diag", "GET", "", "diag", invalid)
    end if
end sub

sub loadLogs(force as Boolean)
    if force then
        m.logsLoaded = false
        showToast(T("toast_refresh"))
    end if
    if not m.logsLoaded then
        m.logsLoaded = true
        queueReq(m.manager + "/api/logs", "GET", "", "logs", invalid)
    end if
end sub

sub sendRemote(action as String, key as String, appId as String, path as String)
    form = "action=" + urlEncode(action)
    if key <> "" then form = form + "&key=" + urlEncode(key)
    if appId <> "" then form = form + "&id=" + urlEncode(appId)
    if path <> "" then form = form + "&path=" + urlEncode(path)
    queueReq(m.manager + "/api/remote", "POST", form, "remote", {
        action: action, key: key, id: appId, path: path
    })
end sub

sub runTweak(tw as Object, kind as String, base as String)
    if tw = invalid then return
    demoT = T("run_fail")
    if not m.statusOnline then
        showModal(demoT, T("tw_offline") + Chr(10) + m.manager, T("modal_hint"))
        return
    end if
    rel = ""
    if kind = "install" then rel = getStr(tw, "install")
    if kind = "restore" then rel = getStr(tw, "restore")
    tid = getStr(tw, "id")
    name = getStr(tw, "name")
    if name = "" then name = tid
    if rel = "" or tid = "" then
        showModal(demoT, "tweak sem script " + kind + ": " + tid, T("modal_hint"))
        return
    end if
    url = trimSlash(base) + "/" + rel
    print "MIRAGEM: tweak "; tid; " "; kind; " script="; url
    showToast(T("toast_tw_start") + " " + name)
    queueReq(url, "GET", "", "tweakscript", {
        tw: tw, kind: kind, base: base, id: tid, name: name
    })
end sub

' ---------------------------------------------------------------- chrome

function pad2(n as Integer) as String
    s = Str(n).Trim()
    if Len(s) < 2 then s = "0" + s
    return s
end function

sub updateNavVisual()
    idx = m.navIndex
    if idx < 0 then idx = 0
    if idx > m.nav.Count() - 1 then idx = m.nav.Count() - 1
    for i = 0 to m.nav.Count() - 1
        lb = m.top.findNode("nav" + Str(i).Trim())
        if lb <> invalid then
            key = m.nav[i]
            lb.text = T("nav_" + key)
            if i = idx then
                lb.color = "0x372A40FF"
            else
                lb.color = "0x6F5F78FF"
            end if
        end if
    end for
    m.top.findNode("navActive").translation = [0, idx * 86]
    m.top.findNode("navHalo").translation = [-6, idx * 86 - 5]
    m.top.findNode("navHalo").visible = (m.zone = "nav")
end sub

sub updateHeader()
    updateNavVisual()
    lb = m.top.findNode("langBadge")
    lb.text = UCase(m.lang)
    mgrUp = m.statusOnline
    storeUp = m.storeOnline
    p = "manager: "
    if mgrUp then
        p = p + "online"
    else
        p = p + "offline"
    end if
    p = p + " · loja: "
    if storeUp then
        p = p + "online"
    else
        p = p + "offline"
    end if
    p = p + " · " + hostOf(m.manager)
    pill = m.top.findNode("pill")
    pill.text = p
    if mgrUp then
        pill.color = "0x2F7D5BFF"
    else
        pill.color = "0xA3505FFF"
    end if

    dt = CreateObject("roDateTime")
    dt.ToLocalTime()
    clk = pad2(dt.GetDayOfMonth()) + "/" + pad2(dt.GetMonth()) + "/" + Str(dt.GetYear()).Trim() + "  " + pad2(dt.GetHours()) + ":" + pad2(dt.GetMinutes())
    m.top.findNode("clock").text = clk

    nf = T("nav_foot") + hostOf(m.manager) + Chr(10) + "loja:" + Chr(10) + hostOf(m.storeUrl) + Chr(10) + Chr(10) + "TV IP: " + m.tvIp
    m.top.findNode("navFoot").text = nf
    updateHints()
end sub

sub updateHints()
    h = m.top.findNode("hints")
    if m.zone = "nav" then
        h.text = T("hint_nav")
    else
        h.text = T("hint_content")
    end if
    if m.modalOpen then h.text = T("hint_modal")
end sub

sub refreshView()
    updateHeader()
    renderCurrentView()
end sub

sub showView(view as String)
    m.view = view
    if view = "home" then
        loadHome(false)
    else if view = "tweaks" then
        loadTweaks(false)
    else if view = "system" then
        loadSystem(false)
    else if view = "logs" then
        loadLogs(false)
    else if view = "store" then
        loadStore(false)
    end if
    refreshView()
end sub

function navIndexForView(view as String) as Integer
    if view = "logs" then return 2
    for i = 0 to m.nav.Count() - 1
        if m.nav[i] = view then return i
    end for
    return 0
end function

sub setViewFromNav()
    v = m.nav[m.navIndex]
    m.sel = 0
    m.scroll = 0
    m.zone = "nav"
    showView(v)
    updateFocusVisual()
end sub

sub gotoView(view as String)
    m.navIndex = navIndexForView(view)
    m.sel = 0
    m.scroll = 0
    m.zone = "nav"
    showView(view)
    if m.rows.Count() > 0 then
        m.zone = "content"
    end if
    updateFocusVisual()
end sub

function currentMaxRows() as Integer
    if m.view = "home" then return m.maxRowsHome
    return m.maxRows
end function

sub updateFocusVisual()
    updateNavVisual()
    updateHints()
    for i = 0 to m.visibleRows.Count() - 1
        idx = m.scroll + i
        m.visibleRows[i].focused = (m.zone = "content" and idx = m.sel)
    end for
end sub

sub clearChildren(g as Object)
    if g = invalid then return
    while g.getChildCount() > 0
        g.removeChild(g.getChild(0))
    end while
end sub

function mkRow(title as String, subtitle as String, action as String, tag as String, data, accent as String) as Object
    return { title: title, subtitle: subtitle, action: action, tag: tag, data: data, accent: accent }
end function

sub renderRows(maxRows as Integer)
    rg = m.top.findNode("rows")
    clearChildren(rg)
    m.visibleRows = []
    n = m.rows.Count()
    pe = m.top.findNode("panelEmpty")
    if n = 0 then
        pe.visible = true
        if m.emptyText = invalid then m.emptyText = ""
        pe.text = m.emptyText
        return
    end if
    pe.visible = false
    if m.sel < 0 then m.sel = 0
    if m.sel > n - 1 then m.sel = n - 1
    if m.scroll > m.sel then m.scroll = m.sel
    if m.sel > m.scroll + maxRows - 1 then m.scroll = m.sel - maxRows + 1
    if m.scroll < 0 then m.scroll = 0
    if m.scroll > n - maxRows then m.scroll = n - maxRows
    if m.scroll < 0 then m.scroll = 0
    for local = 0 to maxRows - 1
        idx = m.scroll + local
        if idx >= n then exit for
        r = m.rows[idx]
        node = CreateObject("roSGNode", "MiragemRow")
        node.translation = [0, local * 86]
        node.title = r.title
        node.subtitle = r.subtitle
        node.action = r.action
        node.accent = r.accent
        node.focused = (m.zone = "content" and idx = m.sel)
        rg.appendChild(node)
        m.visibleRows.Push(node)
    end for
end sub

' ---------------------------------------------------------------- tiles

sub renderHomeTiles()
    tg = m.top.findNode("tiles")
    clearChildren(tg)
    sOn = m.statusOnline and m.statusData <> invalid
    if sOn then
        rootFlag = jsonFlag(m.statusData, "root")
        ver = getStr(m.statusData, "version")
        model = getStr(m.statusData, "model")
        if ver = "" then ver = T("online")
        addTile(tg, 0, T("tile_root"), T("on"), clip(ver + " · " + model, 32), "0x2F7D5BFF")
        if not rootFlag then
            tg.getChild(0).value = T("off")
            tg.getChild(0).dotColor = "0xA3505FFF"
        end if
        tvsh = jsonFlag(m.statusData, "tvsh")
        dev = jsonFlag(m.statusData, "devmode")
        sv = T("on")
        dcol = "0x2F7D5BFF"
        if not tvsh then
            sv = T("off")
            dcol = "0xA3505FFF"
        end if
        dsub = "tvsh 2222 · devmode "
        if dev then
            dsub = dsub + T("on")
        else
            dsub = dsub + T("off")
        end if
        addTile(tg, 2, T("tile_shell"), sv, dsub, dcol)
    else
        addTile(tg, 0, T("tile_root"), T("offline"), hostOf(m.manager), "0xA3505FFF")
        addTile(tg, 2, T("tile_shell"), "—", hostOf(m.manager), "0x9A8FA3FF")
    end if

    if m.sysinfo <> invalid then
        sr = jsonFlag(m.sysinfo, "superroot")
        sv2 = T("off")
        col2 = "0xA3505FFF"
        if sr then
            sv2 = T("on")
            col2 = "0x2F7D5BFF"
        end if
        addTile(tg, 1, T("tile_superroot"), sv2, "findtask=" + Str(getInt(m.sysinfo, "findtask")).Trim() + " · lock=" + Str(getInt(m.sysinfo, "lock")).Trim(), col2)
    else
        addTile(tg, 1, T("tile_superroot"), "—", hostOf(m.manager), "0x9A8FA3FF")
    end if

    if m.storeOnline and m.storeData <> invalid then
        cnt = 0
        if m.storeData.tweaks <> invalid then cnt = m.storeData.tweaks.Count()
        addTile(tg, 3, T("tile_store"), T("online"), Str(cnt).Trim() + " tweaks · " + hostOf(m.storeUrl), "0x2F7D5BFF")
    else
        addTile(tg, 3, T("tile_store"), T("offline"), hostOf(m.storeUrl), "0xA3505FFF")
    end if
end sub

sub addTile(tg as Object, idx as Integer, label as String, value as String, subText as String, dotColor as String)
    t = CreateObject("roSGNode", "MiragemTile")
    t.translation = [idx * 354, 0]
    t.label = label
    t.value = value
    t.sub = subText
    t.dotColor = dotColor
    tg.appendChild(t)
end sub

' ---------------------------------------------------------------- views

sub renderCurrentView()
    m.emptyText = ""
    if m.view = "home" then
        renderHome()
    else if m.view = "tweaks" then
        renderTweaks()
    else if m.view = "system" then
        renderSystem()
    else if m.view = "logs" then
        renderLogs()
    else if m.view = "control" then
        renderControl()
    else if m.view = "store" then
        renderStore()
    else if m.view = "settings" then
        renderSettings()
    end if
end sub

sub setViewHeader(eyebrow as String, title as String, subText as String)
    m.top.findNode("eyebrow").text = eyebrow
    m.top.findNode("viewTitle").text = title
    m.top.findNode("viewSub").text = subText
end sub

function storeTweakCount() as Integer
    if m.storeData <> invalid and m.storeData.tweaks <> invalid then return m.storeData.tweaks.Count()
    return 0
end function

function installedCount() as Integer
    n = 0
    for each k in m.installed
        n = n + 1
    end for
    return n
end function

sub renderHome()
    setViewHeader(T("eyebrow"), T("home_title"), T("home_sub"))
    m.top.findNode("tiles").visible = true
    m.top.findNode("rows").translation = [416, 478]
    m.rows = []

    if m.statusOnline then
        m.rows.Push(mkRow(T("home_refresh"), hostOf(m.manager) + " · " + T("online"), T("refresh"), "home_refresh", invalid, "0x4B3A55FF"))
        m.rows.Push(mkRow(T("manager_online"), m.manager + " · root uid 0", "", "", invalid, "0x2F7D5BFF"))
    else
        m.rows.Push(mkRow(T("home_refresh"), hostOf(m.manager) + " · " + T("offline"), T("refresh"), "home_refresh", invalid, "0xA3505FFF"))
        m.rows.Push(mkRow(T("manager_offline"), T("manager_offline_sub"), "", "", invalid, "0xA3505FFF"))
    end if
    m.rows.Push(mkRow(T("home_tweaks"), Str(storeTweakCount()).Trim() + " tweaks na loja · " + Str(installedCount()).Trim() + " instalados", T("open"), "goto_tweaks", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("home_system"), hostOf(m.manager) + " · /api/sysinfo · /api/diag · /api/logs", T("open"), "goto_system", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("home_control"), "ECP via /api/remote · active-app · launch", T("open"), "goto_control", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("home_store"), hostOf(m.storeUrl) + " · index.json", T("open"), "goto_store", invalid, "0x4B3A55FF"))

    renderHomeTiles()
    renderRows(m.maxRowsHome)
    m.top.findNode("footer").text = "Miragem " + m.appVersion + " · manager " + hostOf(m.manager) + " · loja " + hostOf(m.storeUrl) + " · TV IP " + m.tvIp
end sub

sub renderTweaks()
    setViewHeader(T("eyebrow"), T("tweaks_title"), T("tweaks_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []

    mgrTxt = "manager " + T("online")
    if not m.statusOnline then mgrTxt = "manager " + T("offline")
    m.rows.Push(mkRow(T("tw_refresh"), hostOf(m.storeUrl) + " · " + mgrTxt, T("refresh"), "tw_refresh", invalid, "0x4B3A55FF"))
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("tw_offline"), "", "", invalid, "0xA3505FFF"))
    end if

    idx = invalid
    base = ""
    if m.storeData <> invalid then
        idx = m.storeData
        base = m.storeBase
    else if m.twRepoIndex <> invalid then
        idx = m.twRepoIndex
        base = m.repoBase
    end if

    if idx = invalid then
        if m.storeLoaded then
            m.rows.Push(mkRow(T("tw_store_fail"), hostOf(m.storeUrl) + " · " + m.storeError, T("retry"), "tw_refresh", invalid, "0xA3505FFF"))
        else
            m.rows.Push(mkRow(T("loading"), hostOf(m.storeUrl), "", "", invalid, "0x4B3A55FF"))
        end if
    else
        addCatalogRows(idx, base)
    end if

    renderRows(m.maxRows)
    st = "tweaks: " + Str(storeTweakCount()).Trim() + " · instalados: " + Str(installedCount()).Trim()
    st = st + " · engine: "
    if m.twEngine then
        st = st + "sim"
    else
        st = st + "nao"
    end if
    st = st + " · youtube: " + Str(m.twYoutube).Trim()
    m.top.findNode("footer").text = st
end sub

sub renderStore()
    setViewHeader(T("eyebrow"), T("store_title"), T("store_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    m.rows.Push(mkRow(T("store_refresh"), hostOf(m.storeUrl), T("refresh"), "store_refresh", invalid, "0x4B3A55FF"))
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("tw_offline"), "", "", invalid, "0xA3505FFF"))
    end if
    if m.storeData = invalid then
        if m.storeLoaded then
            m.rows.Push(mkRow(T("tw_store_fail"), hostOf(m.storeUrl) + " · " + m.storeError, T("retry"), "store_refresh", invalid, "0xA3505FFF"))
        else
            m.emptyText = T("loading")
        end if
    else
        nm = getStr(m.storeData, "name")
        desc = getStr(m.storeData, "description")
        upd = getStr(m.storeData, "updated")
        cnt = storeTweakCount()
        m.rows.Push(mkRow(nm, hostOf(m.storeUrl) + " · " + clip(desc, 90) + " · " + Str(cnt).Trim() + " tweaks · " + upd, "", "", invalid, "0x2F7D5BFF"))
        addCatalogRows(m.storeData, m.storeBase)
    end if
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Loja: " + m.storeUrl + " · " + Str(storeTweakCount()).Trim() + " tweaks"
end sub

sub addCatalogRows(idx as Object, base as String)
    if idx = invalid then return
    twks = idx.tweaks
    if twks = invalid then return
    cats = idx.categories
    catNames = {}
    if cats <> invalid then
        for each c in cats
            cid = getStr(c, "id")
            cname = getStr(c, "name")
            if cname = "" then cname = cid
            if cid <> "" then catNames[cid] = cname
        end for
    end if
    used = {}
    if cats <> invalid then
        for each c in cats
            cid = getStr(c, "id")
            cname = getStr(c, "name")
            if cname = "" then cname = cid
            for each tw in twks
                tid = getStr(tw, "id")
                if tid <> "" and not used.DoesExist(tid) and getStr(tw, "category") = cid then
                    addCatalogRow(tw, cname, base)
                    used[tid] = true
                end if
            end for
        end for
    end if
    for each tw in twks
        tid = getStr(tw, "id")
        if tid <> "" and not used.DoesExist(tid) then
            cid = getStr(tw, "category")
            cname = cid
            if catNames.DoesExist(cid) then cname = catNames[cid]
            addCatalogRow(tw, cname, base)
            used[tid] = true
        end if
    end for
end sub

sub addCatalogRow(tw as Object, catName as String, base as String)
    tid = getStr(tw, "id")
    name = getStr(tw, "name")
    if name = "" then name = tid
    ver = getStr(tw, "version")
    desc = getStr(tw, "description")
    typ = getStr(tw, "type")
    if typ = "" then typ = "script"
    exp = jsonFlag(tw, "experimental")
    isInst = false
    if m.installed.DoesExist(tid) then isInst = true
    kind = "install"
    act = T("install")
    col = "0x4B3A55FF"
    if isInst then
        kind = "restore"
        act = T("restore")
        col = "0x2F7D5BFF"
    else if exp then
        col = "0xA3505FFF"
    end if
    title = name
    if ver <> "" then title = title + "  v" + ver
    if exp then title = title + "  [" + T("experimental") + "]"
    subText = clip(catName + " · " + typ + " · " + desc, 150)
    data = { tw: tw, kind: kind, base: base, id: tid, name: name }
    m.rows.Push(mkRow(title, subText, act, "tw_run", data, col))
end sub

sub renderSystem()
    setViewHeader(T("eyebrow"), T("system_title"), T("system_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    m.rows.Push(mkRow(T("sys_refresh"), hostOf(m.manager), T("refresh"), "sys_refresh", invalid, "0x4B3A55FF"))
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("manager_offline_sub"), "", "", invalid, "0xA3505FFF"))
    end if

    if m.sysinfo <> invalid then
        si = m.sysinfo
        fw = getStr(si, "firmware")
        model = getStr(si, "model")
        up = getInt(si, "uptime")
        m.rows.Push(mkRow(T("sys_info_sys"), "firmware " + fw + " · modelo " + model + " · uptime " + fmtUptime(up) + " · IP " + m.tvIp, "", "", invalid, "0x2F7D5BFF"))
        mt = getInt(si, "mem_total_kb")
        mf = getInt(si, "mem_free_kb")
        tt = getInt(si, "tmp_total_kb")
        tf = getInt(si, "tmp_free_kb")
        nt = getInt(si, "nvram_total_kb")
        nf = getInt(si, "nvram_free_kb")
        m.rows.Push(mkRow(T("sys_info_mem"), "RAM " + fmtMB(mf) + " livres de " + fmtMB(mt) + " · /tmp " + fmtMB(tf) + " de " + fmtMB(tt) + " · NVRAM " + fmtMB(nf) + " de " + fmtMB(nt), "", "", invalid, "0x4B3A55FF"))
        rtxt = "root sim"
        if not jsonFlag(si, "root") then rtxt = "root nao"
        stxt = "superroot nao"
        if jsonFlag(si, "superroot") then stxt = "superroot sim"
        m.rows.Push(mkRow(T("sys_info_root"), rtxt + " · " + stxt + " · findtask=" + Str(getInt(si, "findtask")).Trim() + " · lock=" + Str(getInt(si, "lock")).Trim(), "", "", invalid, "0x2F7D5BFF"))
        dnsTxt = ""
        if si.dns <> invalid then
            for each d in si.dns
                if dnsTxt <> "" then dnsTxt = dnsTxt + ", "
                dnsTxt = dnsTxt + d
            end for
        end if
        ub = "nao"
        if jsonFlag(si, "update_blocked") then ub = "sim"
        m.rows.Push(mkRow(T("sys_info_net"), "DNS " + dnsTxt + " · update bloqueado: " + ub + " · tweaks instalados: " + Str(getInt(si, "tweaks_installed")).Trim(), "", "", invalid, "0x4B3A55FF"))
    end if

    m.rows.Push(mkRow(T("sys_logs"), "/api/logs · miragemd · home-lite · dmesg", T("open"), "goto_logs", invalid, "0x4B3A55FF"))

    if m.diag = invalid then
        if m.diagError <> "" then
            m.rows.Push(mkRow("Diagnóstico indisponível", m.diagError, T("retry"), "sys_refresh", invalid, "0xA3505FFF"))
        end if
    else
        sm = m.diag.summary
        if sm <> invalid then
            st = T("sys_summary") + ": " + Str(getInt(sm, "ok")).Trim() + " ok · " + Str(getInt(sm, "warn")).Trim() + " avisos · " + Str(getInt(sm, "fail")).Trim() + " falhas"
            m.rows.Push(mkRow(st, "GET /api/diag", "", "", invalid, "0x4B3A55FF"))
        end if
        checks = m.diag.checks
        if checks <> invalid then
            for each c in checks
                lev = LCase(getStr(c, "level"))
                col = "0x4B3A55FF"
                if lev = "ok" then col = "0x2F7D5BFF"
                if lev = "warn" then col = "0xB8860BFF"
                if lev = "fail" then col = "0xA3505FFF"
                m.rows.Push(mkRow(getStr(c, "name"), getStr(c, "detail"), UCase(lev), "", invalid, col))
            end for
        end if
    end if
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Sistema · /api/sysinfo · /api/diag · manager " + hostOf(m.manager)
end sub

sub renderLogs()
    setViewHeader(T("eyebrow"), T("logs_title"), T("logs_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    m.rows.Push(mkRow(T("logs_refresh"), hostOf(m.manager), T("refresh"), "logs_refresh", invalid, "0x4B3A55FF"))
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("manager_offline_sub"), "", "", invalid, "0xA3505FFF"))
    end if
    if m.logs = invalid then
        if m.logsError <> "" then
            m.rows.Push(mkRow("Logs indisponíveis", m.logsError, T("retry"), "logs_refresh", invalid, "0xA3505FFF"))
        end if
    else
        lgs = m.logs.logs
        if lgs <> invalid then
            for each lg in lgs
                txt = getStr(lg, "text")
                m.rows.Push(mkRow(getStr(lg, "name"), getStr(lg, "id") + " · " + Str(Len(txt)).Trim() + " chars", T("log_view"), "log_view", lg, "0x4B3A55FF"))
            end for
        end if
    end if
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Logs · GET /api/logs"
end sub

sub renderControl()
    setViewHeader(T("eyebrow"), T("control_title"), T("control_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("manager_offline_sub"), "", "", invalid, "0xA3505FFF"))
    end if
    keys = [
        { k: "Home", l: "ctrl_home" }, { k: "Back", l: "ctrl_back" },
        { k: "Up", l: "ctrl_up" }, { k: "Down", l: "ctrl_down" },
        { k: "Left", l: "ctrl_left" }, { k: "Right", l: "ctrl_right" },
        { k: "Select", l: "ctrl_ok" }, { k: "Play", l: "ctrl_play" },
        { k: "VolumeUp", l: "ctrl_volup" }, { k: "VolumeDown", l: "ctrl_voldown" },
        { k: "Mute", l: "ctrl_mute" }, { k: "Power", l: "ctrl_power" },
        { k: "Info", l: "ctrl_info" }, { k: "Replay", l: "ctrl_replay" },
        { k: "Fwd", l: "ctrl_fwd" }, { k: "Rev", l: "ctrl_rev" }
    ]
    for each kk in keys
        m.rows.Push(mkRow(T(kk.l), "ECP key · " + kk.k, T("send"), "remote_key", kk.k, "0x4B3A55FF"))
    end for
    m.rows.Push(mkRow(T("ctrl_reload"), "POST /api/remote · action=reload", T("send"), "remote_reload", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("ctrl_query"), "action=query · path=active-app", T("send"), "remote_query", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("ctrl_launch") + ": " + m.launchId, "action=launch · id=" + m.launchId, T("send"), "remote_launch", invalid, "0x2F7D5BFF"))
    m.rows.Push(mkRow(T("ctrl_setid"), "abre o teclado para digitar o ID", T("edit"), "remote_setid", invalid, "0x4B3A55FF"))
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Controle ECP via manager " + hostOf(m.manager) + " · app padrão: " + m.launchId
end sub

sub renderSettings()
    setViewHeader(T("eyebrow"), T("settings_title"), T("settings_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    m.rows.Push(mkRow(T("set_manager"), m.manager, T("edit"), "settings_edit_manager", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_store"), m.storeUrl, T("edit"), "settings_edit_store", invalid, "0x4B3A55FF"))
    langAct = "PT → EN"
    if m.lang = "en" then langAct = "EN → PT"
    m.rows.Push(mkRow(T("set_lang"), "Português (PT) · English (EN)", langAct, "settings_lang", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_launchid"), m.launchId, T("edit"), "remote_setid", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_test"), "GET /api/status · /api/sysinfo · /index.json", T("test"), "settings_test", invalid, "0x2F7D5BFF"))
    m.rows.Push(mkRow(T("set_reset"), m.defaultManager + " · " + m.defaultStore, T("reset"), "settings_reset", invalid, "0xA3505FFF"))
    m.rows.Push(mkRow(T("set_info"), "Miragem " + m.appVersion + " · SceneGraph · roRegistrySection(Miragem) + pkg:/config.json · store " + hostOf(m.storeUrl), "", "", invalid, "0x4B3A55FF"))
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Ajustes salvos em roRegistrySection(Miragem) · manager " + m.manager + " · loja " + m.storeUrl
end sub

' ---------------------------------------------------------------- actions

sub resetDefaults()
    m.manager = m.defaultManager
    m.storeUrl = m.defaultStore
    m.launchId = m.defaultLaunchId
    m.storeBase = m.storeUrl
    m.storeData = invalid
    m.storeOnline = false
    m.storeError = ""
    m.twRepoIndex = invalid
    m.twFallbackTried = false
    m.statusData = invalid
    m.statusOnline = false
    m.sysinfo = invalid
    m.diag = invalid
    m.logs = invalid
    m.installed = {}
    m.statusLoaded = false
    m.sysLoaded = false
    m.diagLoaded = false
    m.logsLoaded = false
    m.twStatusLoaded = false
    m.twReposLoaded = false
    m.storeLoaded = false
    saveConfig()
    showToast(T("toast_reset"))
    showView(m.view)
end sub

sub refreshCurrent()
    if m.view = "home" then
        loadHome(true)
    else if m.view = "tweaks" then
        loadTweaks(true)
    else if m.view = "system" then
        loadSystem(true)
    else if m.view = "logs" then
        loadLogs(true)
    else if m.view = "store" then
        loadStore(true)
    else
        showToast(T("toast_refresh"))
    end if
    refreshView()
end sub

sub activateRow(index as Integer)
    if index < 0 or index >= m.rows.Count() then return
    r = m.rows[index]
    tag = r.tag
    if tag = "" then return
    d = r.data
    if tag = "home_refresh" then
        loadHome(true)
    else if tag = "goto_tweaks" then
        gotoView("tweaks")
    else if tag = "goto_system" then
        gotoView("system")
    else if tag = "goto_control" then
        gotoView("control")
    else if tag = "goto_store" then
        gotoView("store")
    else if tag = "goto_logs" then
        gotoView("logs")
    else if tag = "sys_refresh" then
        loadSystem(true)
    else if tag = "logs_refresh" then
        loadLogs(true)
    else if tag = "tw_refresh" then
        loadTweaks(true)
    else if tag = "store_refresh" then
        loadStore(true)
    else if tag = "tw_run" then
        if d <> invalid then
            runTweak(d.tw, d.kind, d.base)
        end if
    else if tag = "log_view" then
        if d <> invalid then
            txt = getStr(d, "text")
            if txt = "" then txt = "(vazio)"
            showModal(getStr(d, "name"), tailText(txt, 3600), T("modal_hint"))
        end if
    else if tag = "remote_key" then
        sendRemote("key", d, "", "")
    else if tag = "remote_reload" then
        sendRemote("reload", "", "", "")
    else if tag = "remote_query" then
        sendRemote("query", "", "", "active-app")
    else if tag = "remote_launch" then
        sendRemote("launch", "", m.launchId, "")
    else if tag = "remote_setid" then
        openKeyboard(T("ctrl_setid"), m.launchId, "launchId")
    else if tag = "settings_edit_manager" then
        openKeyboard(T("set_manager"), m.manager, "manager")
    else if tag = "settings_edit_store" then
        openKeyboard(T("set_store"), m.storeUrl, "store")
    else if tag = "settings_lang" then
        toggleLang()
        refreshView()
    else if tag = "settings_test" then
        loadHome(true)
    else if tag = "settings_reset" then
        resetDefaults()
    end if
end sub

' ---------------------------------------------------------------- modal / keyboard

sub showModal(title as String, body as String, hint as String)
    m.top.findNode("modalTitle").text = title
    m.top.findNode("modalBody").text = body
    if hint = "" then hint = T("modal_hint")
    m.top.findNode("modalHint").text = hint
    m.top.findNode("modal").visible = true
    m.modalOpen = true
    updateHints()
end sub

sub closeModal()
    m.top.findNode("modal").visible = false
    m.modalOpen = false
    updateHints()
    updateFocusVisual()
end sub

sub showToast(t as String)
    m.top.findNode("toast").text = t
    m.top.findNode("toast").visible = true
    m.top.findNode("toastBg").visible = true
    m.toastTicks = 8
end sub

sub hideToast()
    m.top.findNode("toast").visible = false
    m.top.findNode("toastBg").visible = false
end sub

sub openKeyboard(title as String, current as String, target as String)
    if m.kbDialog <> invalid then return
    dlg = CreateObject("roSGNode", "KeyboardDialog")
    if dlg = invalid then
        showToast("Teclado indisponível")
        return
    end if
    dlg.title = title
    dlg.message = T("kb_hint")
    dlg.buttons = [T("kb_ok"), T("kb_cancel")]
    dlg.text = current
    dlg.observeField("buttonSelected", "onKeyboardButton")
    m.kbDialog = dlg
    m.kbTarget = target
    m.top.appendChild(dlg)
    dlg.setFocus(true)
end sub

sub closeKeyboardCancel()
    if m.kbDialog <> invalid then
        m.top.removeChild(m.kbDialog)
        m.kbDialog = invalid
        m.kbTarget = ""
        m.top.setFocus(true)
        refreshView()
    end if
end sub

sub onKeyboardButton(ev as Object)
    if m.kbDialog = invalid then return
    idx = ev.GetData()
    txt = m.kbDialog.text
    target = m.kbTarget
    m.top.removeChild(m.kbDialog)
    m.kbDialog = invalid
    m.kbTarget = ""
    m.top.setFocus(true)

    if idx = 0 then
        txt = TrimStr(txt)
        if txt <> "" then
            if target = "manager" then
                m.manager = trimSlash(txt)
                saveConfig()
                clearDataFlags()
                showToast(T("toast_saved"))
                showView(m.view)
            else if target = "store" then
                m.storeUrl = trimSlash(txt)
                m.storeBase = m.storeUrl
                saveConfig()
                clearDataFlags()
                showToast(T("toast_saved"))
                showView(m.view)
            else if target = "launchId" then
                m.launchId = txt
                saveConfig()
                showToast(T("toast_saved"))
                refreshView()
            end if
        end if
    end if
    refreshView()
end sub

sub clearDataFlags()
    m.statusData = invalid
    m.statusOnline = false
    m.statusLoaded = false
    m.sysinfo = invalid
    m.sysLoaded = false
    m.diag = invalid
    m.diagLoaded = false
    m.diagError = ""
    m.logs = invalid
    m.logsLoaded = false
    m.logsError = ""
    m.storeData = invalid
    m.storeOnline = false
    m.storeLoaded = false
    m.storeError = ""
    m.twRepoIndex = invalid
    m.twRepos = []
    m.twReposLoaded = false
    m.twStatusLoaded = false
    m.installed = {}
    m.twFallbackTried = false
end sub

' ---------------------------------------------------------------- keys

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if m.kbDialog <> invalid then
        if key = "back" then
            closeKeyboardCancel()
            return true
        end if
        return false
    end if

    if m.modalOpen then
        if key = "OK" or key = "back" then
            closeModal()
        end if
        return true
    end if

    if key = "replay" then
        refreshCurrent()
        return true
    end if

    if key = "back" then
        if m.kbDialog <> invalid then return false
        if m.view = "logs" then
            gotoView("system")
            return true
        end if
        if m.zone = "content" then
            m.zone = "nav"
            updateFocusVisual()
            return true
        end if
        if m.view <> "home" then
            m.navIndex = 0
            gotoView("home")
            return true
        end if
        return false
    end if

    if m.zone = "nav" then
        if key = "up" then
            if m.navIndex > 0 then
                m.navIndex = m.navIndex - 1
                setViewFromNav()
            end if
            return true
        else if key = "down" then
            if m.navIndex < m.nav.Count() - 1 then
                m.navIndex = m.navIndex + 1
                setViewFromNav()
            end if
            return true
        else if key = "right" or key = "OK" then
            if m.rows.Count() > 0 then
                m.zone = "content"
                m.sel = 0
                m.scroll = 0
                renderRows(currentMaxRows())
                updateFocusVisual()
            end if
            return true
        end if
    else
        if key = "up" then
            if m.sel > 0 then
                m.sel = m.sel - 1
                renderRows(currentMaxRows())
                updateFocusVisual()
            end if
            return true
        else if key = "down" then
            if m.sel < m.rows.Count() - 1 then
                m.sel = m.sel + 1
                renderRows(currentMaxRows())
                updateFocusVisual()
            end if
            return true
        else if key = "left" then
            m.zone = "nav"
            updateFocusVisual()
            return true
        else if key = "right" then
            return true
        else if key = "OK" then
            activateRow(m.sel)
            return true
        end if
    end if
    return false
end function
