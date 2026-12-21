' HTTP assincrono em Task: GET/POST (string), GET para arquivo e POST de arquivo
' (download/upload binario da Loja) com timeout configuravel.

sub init()
    m.top.functionName = "doRequest"
end sub

function nowSec() as Integer
    return CreateObject("roDateTime").AsSeconds()
end function

function doRequest() as Object
    res = {
        reqId: m.top.reqId,
        ok: false,
        status: 0,
        body: "",
        error: "",
        url: m.top.url
    }
    url = m.top.url
    if url = invalid or url = "" then
        res.error = "URL vazia"
        m.top.payload = res
        return res
    end if

    op = "http"
    if m.top.op <> invalid and m.top.op <> "" then op = LCase(m.top.op)
    timeoutSec = 12
    if m.top.timeoutSec <> invalid and m.top.timeoutSec > 0 then timeoutSec = m.top.timeoutSec

    http = CreateObject("roUrlTransfer")
    http.SetUrl(url)
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.InitClientCertificates()
    http.EnableEncodings(true)
    port = CreateObject("roMessagePort")
    http.SetMessagePort(port)

    method = "GET"
    if m.top.method <> invalid then method = UCase(m.top.method)
    sent = false
    if op = "getfile" then
        path = m.top.filePath
        if path = invalid or path = "" then
            res.error = "arquivo de destino vazio"
            m.top.payload = res
            return res
        end if
        sent = http.AsyncGetToFile(path)
    else if op = "postfile" then
        path = m.top.filePath
        if path = invalid or path = "" then
            res.error = "arquivo de origem vazio"
            m.top.payload = res
            return res
        end if
        ct = "text/plain"
        if m.top.contentType <> invalid and m.top.contentType <> "" then ct = m.top.contentType
        http.AddHeader("Content-Type", ct)
        sent = http.AsyncPostFromFile(path)
    else if method = "POST" then
        http.AddHeader("Content-Type", "application/x-www-form-urlencoded")
        body = ""
        if m.top.body <> invalid then body = m.top.body
        sent = http.AsyncPostFromString(body)
    else
        sent = http.AsyncGetToString()
    end if

    if not sent then
        res.error = "falha ao iniciar requisicao"
        m.top.payload = res
        return res
    end if

    deadline = nowSec() + timeoutSec
    done = false
    while not done
        msg = wait(1000, port)
        if msg = invalid then
            if nowSec() >= deadline then
                http.AsyncCancel()
                res.error = "timeout"
                done = true
            end if
        else if type(msg) = "roUrlEvent" then
            if msg.GetSourceIdentity() <> http.GetIdentity() then
                ' ignora eventos de requisicoes antigas
            else
                code = msg.GetResponseCode()
                if code = invalid then code = 0
                res.status = code
                if op <> "getfile" then
                    text = msg.GetString()
                    if text = invalid then text = ""
                    res.body = text
                end if
                if code >= 200 and code < 300 then
                    res.ok = true
                else
                    reason = msg.GetFailureReason()
                    if reason = invalid then reason = ""
                    res.error = "HTTP " + Str(code).Trim()
                    if reason <> "" then res.error = res.error + " " + reason
                end if
                done = true
            end if
        end if
        if not done and nowSec() >= deadline then
            http.AsyncCancel()
            res.error = "timeout"
            done = true
        end if
    end while

    m.top.payload = res
    return res
end function
