' Miragem NDK - wrapper minimo (sem SceneGraph no caminho normal).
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
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "MRG_RONDK_TYPE=" + type(ndk)
    if ndk = invalid then
        ShowError("Miragem NDK: roNDK invalid (root/superroot/whitelist). Rode apps.sh install miragem (ou apply.sh apply dev) no PC.")
        return
    end if
    ndk.Start("pkg:/bin/miragem_ndk", [], ["MIRAGEM_ENV=roku-ndk", "MIRAGEM_APP=ndk"])
    print "MRG_NDK_START_RETURNED"
    while true
        wait(1000, port)
    end while
end sub
