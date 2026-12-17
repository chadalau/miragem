' Miragem NDK - wrapper minimo (sem roSGScreen no caminho normal).
' Sem root+superroot/patch o roNDK fica invalid e mostramos MiragemErrorScene.
' Com root+patch o nativo desenha via DirectFB (miragem_display_helper) e le o
' controle por roku_input_helper (libRokuNDK).
sub ShowError(message as string)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("MiragemErrorScene")
    if scene <> invalid then
        scene.message = message
    end if
    screen.show()
    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent" then
            if msg.isScreenClosed() then exit while
        end if
    end while
end sub

sub Main()
    print "MIRAGEM_NDK_MAIN_START"
    port = CreateObject("roMessagePort")
    ' Janela para o patch GOT RAM-only do SdkLauncher (quando o slot exige).
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "MIRAGEM_NDK_RONDK=" + type(ndk)
    if ndk = invalid then
        print "MIRAGEM_NDK_ERROR_NO_ROOT_OR_PATCH"
        ShowError("Miragem NDK: root/superroot ou patch ausentes. Reative o root na TV e rode apps.sh install miragem (ou apply.sh apply dev) no PC.")
        return
    end if
    print "MIRAGEM_NDK_START_BEGIN"
    ret = ndk.Start("pkg:/bin/miragem_ndk", [], ["MIRAGEM_ENV=roku-ndk", "MIRAGEM_APP=ndk"])
    print "MIRAGEM_NDK_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
