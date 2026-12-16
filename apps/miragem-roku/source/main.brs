' Miragem - canal Roku (SceneGraph) para status, tweaks, sistema,
' diagnostico/logs, controle ECP e loja de tweaks.
'
' Funciona em slot SDK comum (Main) e tambem aceita os shims SGDEX.

sub Main(args as Object)
    MiragemRun(args)
end sub

function GetSceneName() as String
    return "MiragemScene"
end function

sub MainInit(screen as Object, args as Object)
    ' SGDEX cria a cena sozinho.
end sub

sub MainHandleEvent(msg as Object)
end sub

sub MiragemRun(args as Object)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)
    scene = screen.CreateScene("MiragemScene")
    screen.Show()
    scene.SetFocus(true)

    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent"
            if msg.IsScreenClosed() then return
        end if
    end while
end sub
