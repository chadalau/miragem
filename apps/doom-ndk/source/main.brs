sub Main()
    print "DOOM_NDK_MAIN_START"
    screen = CreateObject("roSGScreen")
    m.port = CreateObject("roMessagePort")
    screen.setMessagePort(m.port)
    scene = screen.CreateScene("DoomScene")
    screen.show()
    while true
        msg = wait(0, m.port)
        if type(msg) = "roSGScreenEvent"
            if msg.isScreenClosed() then
                print "DOOM_NDK_SCREEN_CLOSED"
                exit while
            end if
        end if
    end while
end sub
