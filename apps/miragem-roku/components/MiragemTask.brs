' HTTP assincrono em Task: GET/POST com corpo e resposta (roUrlEvent).

sub init()
    m.top.functionName = "doRequest"
end sub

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

    http = CreateObject("roUrlTransfer")
    http.SetUrl(url)
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.InitClientCertificates()
    http.SetMinimumTransferRate(1, 8)
    http.EnableEncodings(true)
    port = CreateObject("roMessagePort")
    http.SetMessagePort(port)

    method = "GET"
    if m.top.method <> invalid then method = UCase(m.top.method)
    sent = false
    if method = "POST" then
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

    done = false
    while not done
        msg = wait(12000, port)
        if msg = invalid then
            res.error = "timeout"
            done = true
        else if type(msg) = "roUrlEvent" then
            if msg.GetSourceIdentity() <> http.GetIdentity() then
                ' ignora eventos de requisicoes antigas
            else
                code = msg.GetResponseCode()
                if code = invalid then code = 0
                res.status = code
                text = msg.GetString()
                if text = invalid then text = ""
                res.body = text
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
    end while

    m.top.payload = res
    return res
end function
