' Doom NDK - wrapper minimo (sem SceneGraph/UI BrightScript).
' Sem root/patch ativo o roNDK fica invalid e mostramos uma tela de erro.
' Com root+patch o app nativo desenha via DirectFB (doom_display_helper).
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("DoomErrorScene")
    if scene <> invalid then
        scene.message = "Doom NDK: root + patch ausentes. Reative o root na TV e rode run.sh (ou apply.sh apply dev) no PC."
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
    print "DOOM_MAIN_NOSCREEN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "DOOM_MAIN_RONDK=" + type(ndk)
    if ndk = invalid then
        print "DOOM_MAIN_ERROR_NO_ROOT_OR_PATCH"
        ShowNoRoot()
        return
    end if
    print "DOOM_MAIN_START_BEGIN"
    ret = ndk.Start("pkg:/bin/doom_ndk", [], ["DOOM_PORT=45679", "DOOM_ENV=roku-ndk"])
    print "DOOM_MAIN_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
