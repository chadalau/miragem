' Doom NDK - wrapper minimo (sem SceneGraph/UI BrightScript).
' A UI SceneGraph fica por cima da camada DirectFB do compositor; o app
' nativo desenha via doom_display_helper (DirectFB system=roku).
sub Main()
    print "DOOM_MAIN_NOSCREEN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "DOOM_MAIN_RONDK=" + type(ndk)
    if ndk <> invalid then
        print "DOOM_MAIN_START_BEGIN"
        ret = ndk.Start("pkg:/bin/doom_ndk", [], ["DOOM_PORT=45679", "DOOM_ENV=roku-ndk"])
        print "DOOM_MAIN_START_RET=" + type(ret) + " " + str(ret)
    end if
    while true
        wait(1000, port)
    end while
end sub
