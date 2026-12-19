' Half-Life (Xash3D FWGS + SDL2 Roku) - wrapper NDK minimo, sem SceneGraph.
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("XashErrorScene")
    if scene <> invalid then
        scene.message = "Half-Life NDK: root + superroot ausentes. Reative o root na TV e instale/abra pelo gerenciador."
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
    print "XASH_MAIN_NOSCREEN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "XASH_MAIN_RONDK=" + type(ndk)
    if ndk = invalid then
        print "XASH_MAIN_ERROR_NO_ROOT"
        ShowNoRoot()
        return
    end if
    print "XASH_MAIN_START_BEGIN"
    ret = ndk.Start("pkg:/bin/xash3d_launcher", [], ["XASH_ENV=roku-ndk"])
    print "XASH_MAIN_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
