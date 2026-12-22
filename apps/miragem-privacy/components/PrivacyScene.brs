' =====================================================================
' Miragem Privacy - "Dumb TV" (SceneGraph/BrightScript)
' Bloqueia ACR/telemetria/logs/analytics/ads/voz/update automatico via
' /api/tweaks/run do miragemd (root+superroot), mantendo apps/casting.
' =====================================================================

sub init()
    m.manager = "http://127.0.0.1:8090"
    m.appVersion = "1.0.1"
    m.langMode = "auto"
    m.lang = "pt"
    m.locale = ""
    m.scriptText = ""
    m.scriptError = false
    m.sel = 0
    m.busy = false
    m.pendingKind = ""
    m.pendingAuto = false
    m.reqSeq = 0
    m.reqPending = false
    m.curReq = invalid
    m.status = invalid
    m.managerOnline = false
    m.errorMsg = ""
    m.lastTag = ""

    setupStrings()
    resolveLang()

    m.root = m.top.findNode("root")
    res = m.top.currentDesignResolution
    print "MIRAGEM-PRIVACY: init res="; res; " locale="; m.locale; " lang="; m.lang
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

    raw = ReadAsciiFile("pkg:/data/privacy.sh")
    if raw <> invalid and Len(raw) > 100 then
        m.scriptText = raw
    else
        m.scriptError = true
    end if

    m.task = invalid
    m.reqStartedAt = 0
    m.startTimer = CreateObject("roSGNode", "Timer")
    m.startTimer.duration = 0.25
    m.startTimer.repeat = false
    m.startTimer.observeField("fire", "onStartTimer")
    m.startTimer.control = "start"
    m.top.appendChild(m.startTimer)

    m.pollTimer = CreateObject("roSGNode", "Timer")
    m.pollTimer.duration = 1
    m.pollTimer.repeat = true
    m.pollTimer.observeField("fire", "onPollTick")
    m.pollTimer.control = "start"
    m.top.appendChild(m.pollTimer)

    render()
    m.top.setFocus(true)
end sub

sub onStartTimer()
    startStatus(true)
end sub

' ---------------------------------------------------------------- i18n

sub resolveLang()
    if m.langMode = "pt" then
        m.lang = "pt"
        return
    else if m.langMode = "en" then
        m.lang = "en"
        return
    else if m.langMode = "es" then
        m.lang = "es"
        return
    end if
    loc = ""
    di = CreateObject("roDeviceInfo")
    if di <> invalid then
        v = di.GetCurrentLocale()
        if type(v) = "String" then loc = v
    end if
    m.locale = loc
    low = LCase(loc)
    if Left(low, 2) = "pt" then
        m.lang = "pt"
    else if Left(low, 2) = "es" then
        m.lang = "es"
    else
        m.lang = "en"
    end if
end sub

sub setupStrings()
    m.str = {
        pt: {
            lang_label: "PT · idioma da TV",
            pill_online: "MANAGER ONLINE · ROOT + SUPERROOT",
            pill_online_nosr: "MANAGER ONLINE · ROOT SEM SUPERROOT",
            pill_offline: "MANAGER OFFLINE",
            state_active_title: "Proteção ativa",
            state_active_sub: "ACR, telemetria, anúncios, voz e updates automáticos bloqueados. Apps e casting seguem funcionando.",
            state_disabled_title: "Proteção desativada",
            state_disabled_sub: "Regras, hosts e ajustes originais foram restaurados. Pressione Ativar proteção para reaplicar.",
            state_inactive_title: "Proteção inativa",
            state_inactive_sub: "Com root+superroot ativos, o bloqueio é aplicado na hora. Pressione Ativar proteção.",
            state_partial_title: "Proteção parcial",
            state_partial_sub: "Algum componente não ficou ativo. Pressione Ativar proteção para reaplicar e veja o log se persistir.",
            state_offline_title: "Root/manager inativo",
            state_offline_sub: "O gerenciador Miragem (127.0.0.1:8090) não respondeu. Abra o app Miragem, ative root+superroot e volte aqui; pressione OK ou Replay para tentar de novo.",
            state_nosr_title: "Superroot inativo",
            state_nosr_sub: "O root está ativo, mas falta o superroot (mounts). Abra o app Miragem, aplique root+superroot e pressione OK para reaplicar.",
            state_working_apply: "Ativando proteção…",
            state_working_restore: "Restaurando estado original…",
            state_working_status: "Verificando proteção…",
            state_working_sub: "Aplicando no firewall, DNS/hosts e LinkDB da TV. Não feche a TV agora.",
            summary_active: "Firewall + DNS/hosts + LinkDB ativos (sessão/RAM)",
            summary_disabled: "Nenhum bloqueio do Miragem Privacy ativo",
            summary_inactive: "Aguardando aplicação com root+superroot",
            summary_offline: "Sem resposta do manager local",
            summary_working: "Trabalhando…",
            feedback_active: "Pressione Replay para verificar de novo; Back volta para a Home.",
            feedback_disabled: "Preferência salva em /nvram/miragem/privacy/enabled.",
            feedback_inactive: "Ao reabrir ou atualizar, o app reaplica automaticamente se a preferência estiver ativa.",
            feedback_offline: "Abra o Miragem e ative root+superroot; depois volte e pressione OK/Replay.",
            err_manager: "Manager offline ou sem /api/tweaks/run. Abra o Miragem e reative root+superroot.",
            err_parse: "Resposta inválida do manager.",
            err_script: "Script de proteção ausente no pacote do app.",
            err_generic: "Falha ao executar a operação.",
            m_firewall: "Firewall",
            m_dns: "DNS / hosts",
            m_linkdb: "Ajustes LinkDB",
            m_root: "Root / superroot",
            rules_word: "regras",
            blocks_word: "bloqueios",
            domains_word: "domínios",
            applied_word: "aplicados",
            original_word: "originais",
            inactive_word: "inativo",
            partial_word: "parcial",
            yes_word: "sim",
            no_word: "não",
            row_enable: "Ativar proteção",
            row_enable_sub: "Aplica firewall, DNS local e ajustes do sistema agora",
            row_reapply: "Reaplicar proteção",
            row_reapply_sub: "Refaz as regras e hosts para deixar tudo ativo",
            row_disable: "Desativar e restaurar",
            row_disable_sub: "Remove regras, hosts e devolve os ajustes originais",
            row_refresh: "Atualizar status",
            row_refresh_sub: "Replay também atualiza; se estiver ativo, reaplica",
            row_working: "Aguarde a operação terminar…",
            row_working_sub: "O manager está executando o script como root",
            info_title: "O que é bloqueado",
            info_sub: "Domínios confirmados nesta TV + ajustes oficiais do sistema",
            blocked_text: "• Logs/telemetria: logs.roku.com, liberty.logs.roku.com, scribe.logs.roku.com" + Chr(10) + "• Analytics: lat-services.api.data.roku.com, liberty.cores.roku.com, giga.cores.roku.com" + Chr(10) + "• Anúncios/AdID: i.ads.roku.com, identity.ads.roku.com" + Chr(10) + "• Atualizações: sw-update.cs.roku.com, update.roku.com, component-cdn.cs.roku.com" + Chr(10) + "• Voz/áudio: voice.roku.com, voice-service.voice.roku.com, hints.voice.roku.com, wakeword4.cti.roku.com, samples.voice.cti.roku.com" + Chr(10) + "• LinkDB: ACR/DAI, auto-sugestão, AdIdTrackingDisabled, voz, HbbTV DNT, auto-update Bluetooth",
            kept_title: "O que continua funcionando",
            kept_text: "• Apps e streaming (Playlet, +SBT, Pluto, YouTube, Roku Media Player) e Loja" + Chr(10) + "• Cast local: AirPlay/HomeKit, DIAL, SSDP, mDNS e rede local" + Chr(10) + "• ECP 8060, manager 8090, SSH 22 / shell 2222 e entrada HDMI/Xbox" + Chr(10) + "• DNS, DHCP e HTTPS/HTTP dos apps fora da lista bloqueada",
            limit_text: "Sessão/RAM: root/superroot, firewall e hosts não persistem após reboot. Reative root+superroot pelo Miragem e reabra este app. Sem firmware/MTD/flash.",
            footer: "Miragem Privacy 1.0.1 · sessão/RAM · sem firmware/MTD",
            hints: "OK alterna · Replay atualiza · ↑↓ escolhe · Back sai"
        },
        en: {
            lang_label: "EN · TV locale",
            pill_online: "MANAGER ONLINE · ROOT + SUPERROOT",
            pill_online_nosr: "MANAGER ONLINE · ROOT WITHOUT SUPERROOT",
            pill_offline: "MANAGER OFFLINE",
            state_active_title: "Protection active",
            state_active_sub: "ACR, telemetry, ads, voice and automatic updates blocked. Streaming apps and casting keep working.",
            state_disabled_title: "Protection disabled",
            state_disabled_sub: "Rules, hosts and original settings were restored. Press Enable protection to apply again.",
            state_inactive_title: "Protection inactive",
            state_inactive_sub: "With root+superroot active, blocking is applied immediately. Press Enable protection.",
            state_partial_title: "Partial protection",
            state_partial_sub: "A component is not active. Press Enable protection to reapply and check the log if it persists.",
            state_offline_title: "Root/manager offline",
            state_offline_sub: "The Miragem manager (127.0.0.1:8090) did not answer. Open the Miragem app, activate root+superroot and come back; press OK or Replay to retry.",
            state_nosr_title: "Superroot inactive",
            state_nosr_sub: "Root is active but superroot (mounts) is missing. Open the Miragem app, apply root+superroot and press OK to reapply.",
            state_working_apply: "Enabling protection…",
            state_working_restore: "Restoring original state…",
            state_working_status: "Checking protection…",
            state_working_sub: "Applying to firewall, DNS/hosts and LinkDB. Do not power off the TV now.",
            summary_active: "Firewall + DNS/hosts + LinkDB active (session/RAM)",
            summary_disabled: "No Miragem Privacy blocking active",
            summary_inactive: "Waiting for root+superroot to apply",
            summary_offline: "No response from local manager",
            summary_working: "Working…",
            feedback_active: "Press Replay to check again; Back returns to Home.",
            feedback_disabled: "Preference saved in /nvram/miragem/privacy/enabled.",
            feedback_inactive: "On reopen or refresh, the app reapplies automatically if the preference is enabled.",
            feedback_offline: "Open Miragem and activate root+superroot; then come back and press OK/Replay.",
            err_manager: "Manager offline or without /api/tweaks/run. Open Miragem and reactivate root+superroot.",
            err_parse: "Invalid manager response.",
            err_script: "Protection script missing from app package.",
            err_generic: "Failed to run the operation.",
            m_firewall: "Firewall",
            m_dns: "DNS / hosts",
            m_linkdb: "LinkDB settings",
            m_root: "Root / superroot",
            rules_word: "rules",
            blocks_word: "blocks",
            domains_word: "domains",
            applied_word: "applied",
            original_word: "original",
            inactive_word: "inactive",
            partial_word: "partial",
            yes_word: "yes",
            no_word: "no",
            row_enable: "Enable protection",
            row_enable_sub: "Apply firewall, local DNS and system settings now",
            row_reapply: "Reapply protection",
            row_reapply_sub: "Rebuild rules and hosts so everything is active",
            row_disable: "Disable & restore",
            row_disable_sub: "Remove rules/hosts and restore original settings",
            row_refresh: "Refresh status",
            row_refresh_sub: "Replay also refreshes; if enabled, reapplies",
            row_working: "Wait for the operation to finish…",
            row_working_sub: "The manager is running the script as root",
            info_title: "What is blocked",
            info_sub: "Domains confirmed on this TV + official system settings",
            blocked_text: "• Logs/telemetry: logs.roku.com, liberty.logs.roku.com, scribe.logs.roku.com" + Chr(10) + "• Analytics: lat-services.api.data.roku.com, liberty.cores.roku.com, giga.cores.roku.com" + Chr(10) + "• Ads/AdID: i.ads.roku.com, identity.ads.roku.com" + Chr(10) + "• Updates: sw-update.cs.roku.com, update.roku.com, component-cdn.cs.roku.com" + Chr(10) + "• Voice/audio: voice.roku.com, voice-service.voice.roku.com, hints.voice.roku.com, wakeword4.cti.roku.com, samples.voice.cti.roku.com" + Chr(10) + "• LinkDB: ACR/DAI, auto-suggest, AdIdTrackingDisabled, voice, HbbTV DNT, Bluetooth auto-update",
            kept_title: "What keeps working",
            kept_text: "• Apps & streaming (Playlet, +SBT, Pluto, YouTube, Roku Media Player) and Store" + Chr(10) + "• Local cast: AirPlay/HomeKit, DIAL, SSDP, mDNS and LAN" + Chr(10) + "• ECP 8060, manager 8090, SSH 22 / shell 2222 and HDMI/Xbox input" + Chr(10) + "• DNS, DHCP and HTTPS/HTTP for apps outside the blocklist",
            limit_text: "Session/RAM: root/superroot, firewall and hosts do not survive reboot. Reactivate root+superroot in Miragem and reopen this app. No firmware/MTD/flash.",
            footer: "Miragem Privacy 1.0.1 · session/RAM · no firmware/MTD",
            hints: "OK toggle · Replay refresh · ↑↓ select · Back exit"
        },
        es: {
            lang_label: "ES · idioma de la TV",
            pill_online: "MANAGER ONLINE · ROOT + SUPERROOT",
            pill_online_nosr: "MANAGER ONLINE · ROOT SIN SUPERROOT",
            pill_offline: "MANAGER OFFLINE",
            state_active_title: "Protección activa",
            state_active_sub: "ACR, telemetría, anuncios, voz y updates automáticos bloqueados. Apps y casting siguen funcionando.",
            state_disabled_title: "Protección desactivada",
            state_disabled_sub: "Reglas, hosts y ajustes originales restaurados. Pulsa Activar protección para aplicar de nuevo.",
            state_inactive_title: "Protección inactiva",
            state_inactive_sub: "Con root+superroot activos, el bloqueo se aplica al instante. Pulsa Activar protección.",
            state_partial_title: "Protección parcial",
            state_partial_sub: "Algún componente no quedó activo. Pulsa Activar protección para reaplicar y revisa el log si persiste.",
            state_offline_title: "Root/manager inactivo",
            state_offline_sub: "El gestor Miragem (127.0.0.1:8090) no respondió. Abre la app Miragem, activa root+superroot y vuelve; pulsa OK o Replay para reintentar.",
            state_nosr_title: "Superroot inactivo",
            state_nosr_sub: "Root está activo pero falta superroot (mounts). Abre Miragem, aplica root+superroot y pulsa OK para reaplicar.",
            state_working_apply: "Activando protección…",
            state_working_restore: "Restaurando estado original…",
            state_working_status: "Comprobando protección…",
            state_working_sub: "Aplicando en firewall, DNS/hosts y LinkDB. No apagues la TV ahora.",
            summary_active: "Firewall + DNS/hosts + LinkDB activos (sesión/RAM)",
            summary_disabled: "Sin bloqueo de Miragem Privacy activo",
            summary_inactive: "Esperando root+superroot para aplicar",
            summary_offline: "Sin respuesta del gestor local",
            summary_working: "Trabajando…",
            feedback_active: "Pulsa Replay para comprobar de nuevo; Back vuelve a Home.",
            feedback_disabled: "Preferencia guardada en /nvram/miragem/privacy/enabled.",
            feedback_inactive: "Al reabrir o actualizar, la app reaplica automáticamente si la preferencia está activa.",
            feedback_offline: "Abre Miragem y activa root+superroot; luego vuelve y pulsa OK/Replay.",
            err_manager: "Manager offline o sin /api/tweaks/run. Abre Miragem y reactiva root+superroot.",
            err_parse: "Respuesta inválida del manager.",
            err_script: "Falta el script de protección en el paquete.",
            err_generic: "No se pudo ejecutar la operación.",
            m_firewall: "Firewall",
            m_dns: "DNS / hosts",
            m_linkdb: "Ajustes LinkDB",
            m_root: "Root / superroot",
            rules_word: "reglas",
            blocks_word: "bloqueos",
            domains_word: "dominios",
            applied_word: "aplicados",
            original_word: "originales",
            inactive_word: "inactivo",
            partial_word: "parcial",
            yes_word: "sí",
            no_word: "no",
            row_enable: "Activar protección",
            row_enable_sub: "Aplica firewall, DNS local y ajustes del sistema ahora",
            row_reapply: "Reaplicar protección",
            row_reapply_sub: "Rehace reglas y hosts para dejar todo activo",
            row_disable: "Desactivar y restaurar",
            row_disable_sub: "Quita reglas/hosts y devuelve los ajustes originales",
            row_refresh: "Actualizar estado",
            row_refresh_sub: "Replay también actualiza; si está activo, reaplica",
            row_working: "Espera a que termine la operación…",
            row_working_sub: "El manager ejecuta el script como root",
            info_title: "Qué se bloquea",
            info_sub: "Dominios confirmados en esta TV + ajustes oficiales",
            blocked_text: "• Logs/telemetría: logs.roku.com, liberty.logs.roku.com, scribe.logs.roku.com" + Chr(10) + "• Analytics: lat-services.api.data.roku.com, liberty.cores.roku.com, giga.cores.roku.com" + Chr(10) + "• Anuncios/AdID: i.ads.roku.com, identity.ads.roku.com" + Chr(10) + "• Actualizaciones: sw-update.cs.roku.com, update.roku.com, component-cdn.cs.roku.com" + Chr(10) + "• Voz/audio: voice.roku.com, voice-service.voice.roku.com, hints.voice.roku.com, wakeword4.cti.roku.com, samples.voice.cti.roku.com" + Chr(10) + "• LinkDB: ACR/DAI, autosugerencia, AdIdTrackingDisabled, voz, HbbTV DNT, auto-update Bluetooth",
            kept_title: "Qué sigue funcionando",
            kept_text: "• Apps y streaming (Playlet, +SBT, Pluto, YouTube, Roku Media Player) y Tienda" + Chr(10) + "• Cast local: AirPlay/HomeKit, DIAL, SSDP, mDNS y LAN" + Chr(10) + "• ECP 8060, manager 8090, SSH 22 / shell 2222 y entrada HDMI/Xbox" + Chr(10) + "• DNS, DHCP y HTTPS/HTTP de apps fuera de la lista",
            limit_text: "Sesión/RAM: root/superroot, firewall y hosts no persisten tras reiniciar. Reactiva root+superroot en Miragem y reabre esta app. Sin firmware/MTD/flash.",
            footer: "Miragem Privacy 1.0.1 · sesión/RAM · sin firmware/MTD",
            hints: "OK alterna · Replay actualiza · ↑↓ elige · Back sale"
        }
    }
end sub

function T(k as String) as String
    d = m.str[m.lang]
    if d <> invalid and d.DoesExist(k) then
        v = d[k]
        if v <> invalid then return v
    end if
    d = m.str["en"]
    if d <> invalid and d.DoesExist(k) then
        v = d[k]
        if v <> invalid then return v
    end if
    return k
end function

' ---------------------------------------------------------------- helpers

sub onPollTick()
    if not m.reqPending then return
    sec = CreateObject("roDateTime").AsSeconds()
    if sec - m.reqStartedAt > 40 then
        m.reqPending = false
        m.curReq = invalid
        m.busy = false
        m.pendingKind = ""
        m.managerOnline = false
        m.errorMsg = T("err_manager")
        render()
    end if
end sub

function parseJson(txt as Dynamic) as Dynamic
    if txt = invalid then return invalid
    if type(txt) <> "String" then return invalid
    if txt = "" then return invalid
    return ParseJSON(txt)
end function

function getStr(o as Dynamic, k as String) as String
    if o = invalid then return ""
    if type(o) <> "roAssociativeArray" then return ""
    if not o.DoesExist(k) then return ""
    v = o[k]
    if v = invalid then return ""
    if type(v) = "String" then return v
    return ""
end function

function getInt(o as Dynamic, k as String) as Integer
    if o = invalid or type(o) <> "roAssociativeArray" then return 0
    if not o.DoesExist(k) then return 0
    v = o[k]
    if v = invalid then return 0
    if type(v) = "roInt" or type(v) = "roInteger" or type(v) = "Integer" or type(v) = "Float" or type(v) = "Double" or type(v) = "roFloat" or type(v) = "roDouble" then
        return Int(v)
    end if
    if type(v) = "String" then
        return Int(v)
    end if
    return 0
end function

function getObj(o as Dynamic, k as String) as Dynamic
    if o = invalid or type(o) <> "roAssociativeArray" then return invalid
    if not o.DoesExist(k) then return invalid
    return o[k]
end function

function truthy(v as Dynamic) as Boolean
    t = type(v)
    if t = "Boolean" or t = "roBoolean" then
        if v = true then return true
        return false
    end if
    if t = "Integer" or t = "LongInteger" or t = "Float" or t = "Double" or t = "roInt" or t = "roFloat" or t = "roDouble" then
        if v <> 0 then return true
        return false
    end if
    if t = "String" then
        s = LCase(v)
        if s = "true" or s = "1" then return true
    end if
    return false
end function

function snum(v as Integer) as String
    return Str(v).Trim()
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

function buildBody(mode as String, id as String, kind as String) as String
    script = "MODE=" + mode + Chr(10) + m.scriptText
    enc = urlEncode(b64Encode(script))
    return "id=" + id + "&kind=" + kind + "&script=" + enc
end function

sub setText(id as String, txt as String)
    n = m.top.findNode(id)
    if n <> invalid then n.text = txt
end sub

' ---------------------------------------------------------------- http/task

sub startStatus(autoApply as Boolean)
    if m.busy then return
    if m.scriptError then
        m.errorMsg = T("err_script")
        render()
        return
    end if
    m.busy = true
    m.pendingKind = "status"
    m.pendingAuto = autoApply
    m.errorMsg = ""
    render()
    queueReq(buildBody("status", "privacy-status", "restore"), "status")
end sub

sub startAction(mode as String)
    if m.busy then return
    if m.scriptError then
        m.errorMsg = T("err_script")
        render()
        return
    end if
    m.busy = true
    m.pendingKind = mode
    m.pendingAuto = false
    m.errorMsg = ""
    render()
    if mode = "restore" then
        queueReq(buildBody("restore", "privacy", "restore"), "restore")
    else
        queueReq(buildBody("apply", "privacy", "install"), "apply")
    end if
end sub

sub queueReq(body as String, tag as String)
    if m.reqPending then return
    m.reqSeq = m.reqSeq + 1
    req = {
        id: Str(m.reqSeq).Trim(),
        body: body,
        tag: tag
    }
    m.reqPending = true
    m.curReq = req
    m.task = CreateObject("roSGNode", "PrivacyTask")
    m.task.observeField("done", "onTaskDone")
    m.task.reqId = req.id
    m.task.url = m.manager + "/api/tweaks/run"
    m.task.body = req.body
    m.task.timeoutSec = 35
    m.top.appendChild(m.task)
    m.reqStartedAt = CreateObject("roDateTime").AsSeconds()
    m.task.control = "RUN"
end sub

sub onTaskDone()
    if m.task.done <> true then return
    if not m.reqPending then return
    req = m.curReq
    if req = invalid then return
    meta = ReadAsciiFile("tmp:/privacy-resp-meta.txt")
    if meta = invalid then meta = "0|sem resposta"
    p = Instr(1, meta, "|")
    ok = false
    err = ""
    if p > 0 then
        ok = (Left(meta, p - 1) = "1")
        err = Mid(meta, p + 1, Len(meta) - p)
    end if
    body = ReadAsciiFile("tmp:/privacy-resp-body.txt")
    if body = invalid then body = ""
    res = {
        reqId: req.id,
        ok: ok,
        status: 0,
        body: body,
        error: err
    }
    handleTaskResult(res)
end sub

sub handleTaskResult(res as Object)
    if not m.reqPending then return
    req = m.curReq
    if req = invalid then return
    if res = invalid then return
    if getStr(res, "reqId") <> req.id then
        return
    end if
    tag = req.tag
    m.reqPending = false
    m.curReq = invalid
    m.busy = false
    m.pendingKind = ""
    if not truthy(res.ok) then
        m.managerOnline = false
        m.errorMsg = T("err_manager")
        render()
        return
    end if

    m.managerOnline = true
    outer = parseJson(getStr(res, "body"))
    if outer = invalid or type(outer) <> "roAssociativeArray" then
        m.errorMsg = T("err_parse")
        render()
        return
    end if
    outTxt = getStr(outer, "output")
    if outTxt <> "" then outTxt = outTxt.Trim()
    inner = parseJson(outTxt)
    if inner = invalid or type(inner) <> "roAssociativeArray" then
        m.errorMsg = T("err_parse")
        render()
        return
    end if
    m.status = inner
    outerOk = truthy(outer.ok)
    innerOk = truthy(inner.ok)
    if not outerOk or not innerOk then
        rc = getInt(outer, "rc")
        if rc <> 0 then
            m.errorMsg = T("err_generic") + " (rc " + snum(rc) + ")"
        else
            m.errorMsg = T("err_generic")
        end if
        render()
        return
    end if
    m.errorMsg = ""

    if tag = "status" and m.pendingAuto then
        applied = truthy(inner.applied)
        pref = getStr(inner, "pref")
        if not applied and pref <> "off" then
            startAction("apply")
            return
        end if
    end if
    render()
end sub

' ---------------------------------------------------------------- render

sub render()
    if m.top = invalid then return
    m.langBadgeNode = m.top.findNode("langBadge")
    if m.langBadgeNode <> invalid then m.langBadgeNode.text = T("lang_label")

    status = m.status
    hasStatus = (status <> invalid and type(status) = "roAssociativeArray")
    applied = false
    pref = "auto"
    sup = false
    if hasStatus then
        applied = truthy(status.applied)
        pref = getStr(status, "pref")
        if pref = "" then pref = "auto"
        sup = truthy(status.superroot)
    end if
    activeNow = (hasStatus and applied and pref <> "off")

    ' top pill
    if not m.managerOnline then
        setText("pill", T("pill_offline"))
    else if sup then
        setText("pill", T("pill_online"))
    else
        setText("pill", T("pill_online_nosr"))
    end if

    title = ""
    subTxt = ""
    summary = ""
    tColor = "0xFFFFFFFF"
    sColor = "0xD3E9E4FF"

    if m.busy then
        if m.pendingKind = "restore" then
            title = T("state_working_restore")
        else if m.pendingKind = "apply" then
            title = T("state_working_apply")
        else
            title = T("state_working_status")
        end if
        subTxt = T("state_working_sub")
        summary = T("summary_working")
        tColor = "0x9BF0D3FF"
    else if (not m.managerOnline) and (not hasStatus) then
        title = T("state_offline_title")
        subTxt = T("state_offline_sub")
        summary = T("summary_offline")
        tColor = "0xFFD59FFF"
    else if hasStatus and not sup then
        title = T("state_nosr_title")
        subTxt = T("state_nosr_sub")
        summary = T("summary_inactive")
        tColor = "0xFFD59FFF"
    else if hasStatus and activeNow then
        title = T("state_active_title")
        subTxt = T("state_active_sub")
        summary = T("summary_active")
        tColor = "0x9BF0D3FF"
    else if hasStatus and pref = "off" then
        title = T("state_disabled_title")
        subTxt = T("state_disabled_sub")
        summary = T("summary_disabled")
        tColor = "0xE5EEF0FF"
        sColor = "0xB7CDD2FF"
    else if hasStatus then
        st = getStr(status, "state")
        if st = "partial" then
            title = T("state_partial_title")
            subTxt = T("state_partial_sub")
            tColor = "0xFFD59FFF"
        else
            title = T("state_inactive_title")
            subTxt = T("state_inactive_sub")
            tColor = "0xFFD59FFF"
        end if
        summary = T("summary_inactive")
    else
        title = T("state_offline_title")
        subTxt = T("state_offline_sub")
        summary = T("summary_offline")
        tColor = "0xFFD59FFF"
    end if

    setText("stateTitle", title)
    setText("stateSub", subTxt)
    setText("summary", summary)
    n = m.top.findNode("stateTitle")
    if n <> invalid then n.color = tColor
    n = m.top.findNode("stateSub")
    if n <> invalid then n.color = sColor
    n = m.top.findNode("summary")
    if n <> invalid then n.color = tColor

    ' metricas
    setText("m0Name", T("m_firewall"))
    setText("m1Name", T("m_dns"))
    setText("m2Name", T("m_linkdb"))
    setText("m3Name", T("m_root"))

    fwTxt = T("inactive_word")
    dnsTxt = T("inactive_word")
    dbTxt = T("inactive_word")
    rootTxt = T("pill_offline")
    if hasStatus then
        fw = getObj(status, "firewall")
        if fw <> invalid then
            v4 = truthy(fw.v4)
            v6 = truthy(fw.v6)
            rules = getInt(fw, "rules")
            hits = getInt(fw, "hits")
            if v4 or v6 then
                fam = "IPv4"
                if v4 and v6 then
                    fam = "IPv4+IPv6"
                else if not v4 then
                    fam = "IPv6"
                end if
                fwTxt = fam + " · " + snum(rules) + " " + T("rules_word") + " · " + snum(hits) + " " + T("blocks_word")
            else
                fwTxt = T("inactive_word")
            end if
        end if
        dn = getObj(status, "dns")
        if dn <> invalid then
            sh = truthy(dn.system_hosts)
            dh = truthy(dn.dnsmasq_hosts)
            dm = truthy(dn.dnsmasq)
            if sh and dh and dm then
                cnt = getObj(status, "counts")
                nd = 0
                if cnt <> invalid then nd = getInt(cnt, "domains")
                dnsTxt = snum(nd) + " " + T("domains_word") + " → 127.0.0.2"
            else if (sh or dh) then
                ok = 0
                if sh then ok = ok + 1
                if dh then ok = ok + 1
                if dm then ok = ok + 1
                dnsTxt = T("partial_word") + " (" + snum(ok) + "/3)"
            else
                dnsTxt = T("inactive_word")
            end if
        end if
        lb = getObj(status, "linkdb")
        if lb <> invalid then
            matched = getInt(lb, "matched")
            total = getInt(lb, "total")
            if truthy(lb.ok) then
                dbTxt = snum(matched) + "/" + snum(total) + " " + T("applied_word")
            else
                dbTxt = snum(matched) + "/" + snum(total) + " " + T("original_word")
            end if
        end if
        if m.managerOnline then
            if sup then
                rootTxt = "root + superroot"
            else
                rootTxt = "root · " + T("no_word") + " superroot"
            end if
        else
            rootTxt = T("pill_offline")
        end if
    end if
    setText("m0Val", fwTxt)
    setText("m1Val", dnsTxt)
    setText("m2Val", dbTxt)
    setText("m3Val", rootTxt)

    ' linhas de acao
    if m.busy then
        setText("row0Title", T("row_working"))
        setText("row0Sub", T("row_working_sub"))
    else if activeNow then
        setText("row0Title", T("row_disable"))
        setText("row0Sub", T("row_disable_sub"))
    else if hasStatus and pref = "on" then
        setText("row0Title", T("row_reapply"))
        setText("row0Sub", T("row_reapply_sub"))
    else
        setText("row0Title", T("row_enable"))
        setText("row0Sub", T("row_enable_sub"))
    end if
    setText("row1Title", T("row_refresh"))
    setText("row1Sub", T("row_refresh_sub"))
    setText("row0Act", "OK")
    setText("row1Act", "OK")

    updateRows()

    ' painel direito
    setText("infoTitle", T("info_title"))
    setText("infoSub", T("info_sub"))
    setText("blockedText", T("blocked_text"))
    setText("keptTitle", T("kept_title"))
    setText("keptText", T("kept_text"))
    setText("limitText", T("limit_text"))
    setText("footer", T("footer"))
    setText("hints", T("hints"))

    ' feedback
    fb = ""
    if m.errorMsg <> "" then
        fb = m.errorMsg
    else if m.busy then
        fb = T("summary_working")
    else if (not m.managerOnline) and (not hasStatus) then
        fb = T("feedback_offline")
    else if activeNow then
        fb = T("feedback_active")
    else if hasStatus and pref = "off" then
        fb = T("feedback_disabled")
    else if hasStatus then
        fb = T("feedback_inactive")
    else
        fb = T("feedback_offline")
    end if
    setText("feedback", fb)
    n = m.top.findNode("feedback")
    if n <> invalid then
        if m.errorMsg <> "" then
            n.color = "0xFFB39BFF"
        else
            n.color = "0x9BF0D3FF"
        end if
    end if
end sub

sub updateRows()
    for i = 0 to 1
        focused = (m.sel = i) and (not m.busy)
        halo = m.top.findNode("row" + snum(i) + "Halo")
        bg = m.top.findNode("row" + snum(i) + "Bg")
        bar = m.top.findNode("row" + snum(i) + "Bar")
        ab = m.top.findNode("row" + snum(i) + "ActBg")
        if halo <> invalid then halo.visible = focused
        if bg <> invalid then
            if focused then
                bg.color = "0xF2FBF8FF"
            else
                bg.color = "0xFFFFFF22"
            end if
        end if
        if ab <> invalid then
            if focused then
                ab.color = "0x6FE3BEFF"
            else
                ab.color = "0xFFFFFF2B"
            end if
        end if
        if bar <> invalid then
            if i = 0 then
                if focused then
                    bar.color = "0x2BBF9AFF"
                else
                    bar.color = "0x6FE3BEFF"
                end if
            else
                if focused then
                    bar.color = "0x4E9AC4FF"
                else
                    bar.color = "0x7B9CB8FF"
                end if
            end if
        end if
        tl = m.top.findNode("row" + snum(i) + "Title")
        if tl <> invalid then
            if focused then
                tl.color = "0x14343CFF"
            else
                tl.color = "0xFFFFFFFF"
            end if
        end if
        sl = m.top.findNode("row" + snum(i) + "Sub")
        if sl <> invalid then
            if focused then
                sl.color = "0x3C6068FF"
            else
                sl.color = "0xA9CBC6FF"
            end if
        end if
        al = m.top.findNode("row" + snum(i) + "Act")
        if al <> invalid then
            if focused then
                al.color = "0x0E2A30FF"
            else
                al.color = "0xFFFFFFFF"
            end if
        end if
    end for
end sub

' ---------------------------------------------------------------- input

sub activateRow()
    if m.busy then return
    if m.sel = 1 then
        startStatus(true)
        return
    end if
    if m.scriptError then
        m.errorMsg = T("err_script")
        render()
        return
    end if
    hasStatus = (m.status <> invalid and type(m.status) = "roAssociativeArray")
    if not hasStatus or not m.managerOnline then
        startStatus(true)
        return
    end if
    if not truthy(m.status.superroot) then
        startStatus(true)
        return
    end if
    applied = truthy(m.status.applied)
    pref = getStr(m.status, "pref")
    if applied and pref <> "off" then
        startAction("restore")
    else
        startAction("apply")
    end if
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if m.busy then
        if key = "back" then return false
        return true
    end if
    if key = "up" then
        m.sel = 0
        updateRows()
        return true
    else if key = "down" then
        m.sel = 1
        updateRows()
        return true
    else if key = "OK" then
        activateRow()
        return true
    else if key = "replay" then
        startStatus(true)
        return true
    else if key = "back" then
        return false
    else if key = "left" or key = "right" then
        return true
    end if
    return false
end function
