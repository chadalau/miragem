' POST x-www-form-urlencoded assincrono para o manager local (Task).
' Devolve a resposta em tmp:/privacy-resp-body.txt + tmp:/privacy-resp-meta.txt
' (ok|erro) e sinaliza done=true. Campos primitivos de Task nao sao lidos
' pelo Scene neste OS (observador dispara antes da copia entre threads).

sub init()
    m.top.functionName = "doRequest"
end sub

sub finish(reqId as String, ok as Boolean, code as Integer, body as String, err as String)
    okStr = "0"
    if ok then okStr = "1"
    WriteAsciiFile("tmp:/privacy-resp-body.txt", body)
    WriteAsciiFile("tmp:/privacy-resp-meta.txt", okStr + "|" + err)
    m.lastRes = { reqId: reqId, ok: ok, status: code, body: body, error: err }
    m.top.done = true
end sub

function doRequest() as Object
    reqId = m.top.reqId
    url = m.top.url
    m.top.done = false
    if url = invalid or url = "" then
        finish(reqId, false, 0, "", "URL vazia")
        return m.lastRes
    end if

    timeoutSec = 35
    if m.top.timeoutSec <> invalid and m.top.timeoutSec > 0 then timeoutSec = m.top.timeoutSec

    http = CreateObject("roUrlTransfer")
    http.SetUrl(url)
    http.AddHeader("Content-Type", "application/x-www-form-urlencoded")
    port = CreateObject("roMessagePort")
    http.SetMessagePort(port)

    body = ""
    if m.top.body <> invalid then body = m.top.body
    sent = http.AsyncPostFromString(body)
    if not sent then
        finish(reqId, false, 0, "", "falha ao iniciar requisicao")
        return m.lastRes
    end if

    deadline = CreateObject("roDateTime").AsSeconds() + timeoutSec
    done = false
    while not done
        msg = wait(1000, port)
        if msg = invalid then
            if CreateObject("roDateTime").AsSeconds() >= deadline then
                http.AsyncCancel()
                finish(reqId, false, 0, "", "timeout")
                done = true
            end if
        else if type(msg) = "roUrlEvent" then
            if msg.GetSourceIdentity() = http.GetIdentity() then
                code = msg.GetResponseCode()
                if code = invalid then code = 0
                text = msg.GetString()
                if text = invalid then text = ""
                if code >= 200 and code < 300 then
                    finish(reqId, true, code, text, "")
                else
                    reason = msg.GetFailureReason()
                    if reason = invalid then reason = ""
                    err = "HTTP " + Str(code).Trim()
                    if reason <> "" then err = err + " " + reason
                    finish(reqId, false, code, text, err)
                end if
                done = true
            end if
        end if
        if not done and CreateObject("roDateTime").AsSeconds() >= deadline then
            http.AsyncCancel()
            finish(reqId, false, 0, "", "timeout")
            done = true
        end if
    end while
    return m.lastRes
end function
