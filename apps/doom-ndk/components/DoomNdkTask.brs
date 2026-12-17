sub init()
    m.top.functionName = "runNdk"
end sub

sub runNdk()
    print "DOOM_NDK_TASK_WAIT"
    m.top.status = "aguardando patch NDK (8s)..."
    port = CreateObject("roMessagePort")
    wait(8000, port)
    print "DOOM_NDK_TASK_CREATE"
    ndk = CreateObject("roNDK")
    print "DOOM_NDK_RONDK_TYPE=" + type(ndk)
    if ndk = invalid then
        m.top.status = "roNDK INVALID (patch/whitelist?)"
        print "DOOM_NDK_RONDK_INVALID"
        return
    end if
    m.top.status = "roNDK OK; ndk.Start(doom_ndk)"
    print "DOOM_NDK_START_BEGIN"
    args = []
    env = []
    env.Push("DOOM_PORT=45679")
    env.Push("DOOM_ENV=roku-ndk")
    ret = ndk.Start("pkg:/bin/doom_ndk", args, env)
    print "DOOM_NDK_START_RET=" + type(ret) + " " + str(ret)
    m.top.status = "ndk.Start retornou: " + type(ret) + " " + str(ret)
end sub
