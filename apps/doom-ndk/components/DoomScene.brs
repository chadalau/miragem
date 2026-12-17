sub init()
    print "DOOM_SCENE_INIT"
    m.status = m.top.findNode("status")
    m.ndk = CreateObject("roSGNode", "DoomNdkTask")
    m.ndk.observeField("status", "onNdkStatus")
    m.top.setFocus(true)
    m.ndk.control = "RUN"
end sub

sub onNdkStatus()
    print "DOOM_NDK_STATUS=" + m.ndk.status
    if m.status <> invalid then
        m.status.text = "Doom NDK: " + m.ndk.status
    end if
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    ' O controle remoto e' lido pelo processo nativo via libRokuNDK
    ' (roku_input_helper). Consumimos os eventos aqui para Back nao fechar
    ' o app; Home continua sendo tratado pelo sistema (sai do canal).
    return true
end function
