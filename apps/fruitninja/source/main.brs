' Fruit Ninja (Bada port + SDL2 Roku GLES2) - minimal NDK wrapper.
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("FruitNinjaErrorScene")
    if scene <> invalid then
        scene.message = "Fruit Ninja NDK: roNDK invalid (root + superroot ausentes). Reative o root na TV e instale/abra pelo gerenciador."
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
    print "FRUITNINJA_MAIN_NOSCREEN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "FRUITNINJA_MAIN_RONDK=" + type(ndk)
    if ndk = invalid then
        print "FRUITNINJA_MAIN_ERROR_NO_ROOT"
        ShowNoRoot()
        return
    end if
    print "FRUITNINJA_MAIN_START_BEGIN"
    ret = ndk.Start("pkg:/bin/fruitninja_launcher", [], ["FRUITNINJA_ENV=roku-ndk"])
    print "FRUITNINJA_MAIN_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
