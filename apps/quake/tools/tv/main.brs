' Quake (TyrQuake + SDL2 Roku GLES2) - minimal NDK wrapper, no SceneGraph.
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("QuakeErrorScene")
    if scene <> invalid then
        scene.message = "Quake NDK: roNDK invalid (root + superroot ausentes). Reative o root na TV e instale/abra pelo gerenciador."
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
    print "QUAKE_MAIN_NOSCREEN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "QUAKE_MAIN_RONDK=" + type(ndk)
    if ndk = invalid then
        print "QUAKE_MAIN_ERROR_NO_ROOT"
        ShowNoRoot()
        return
    end if
    print "QUAKE_MAIN_START_BEGIN"
    ret = ndk.Start("pkg:/bin/quake_launcher", [], ["QUAKE_ENV=roku-ndk"])
    print "QUAKE_MAIN_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
