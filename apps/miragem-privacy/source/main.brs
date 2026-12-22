' Miragem Privacy - entrada do canal Roku (SceneGraph).

sub Main(args as Object)
    PrivacyRun(args)
end sub

function GetSceneName() as String
    return "PrivacyScene"
end function

sub MainInit(screen as Object, args as Object)
    ' compatibilidade SGDEX (nao usado pelo fluxo direto)
end sub

sub MainHandleEvent(msg as Object)
end sub

sub PrivacyRun(args as Object)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)
    scene = screen.CreateScene("PrivacyScene")
    screen.Show()
    scene.SetFocus(true)

    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent"
            if msg.IsScreenClosed() then return
        end if
    end while
end sub
