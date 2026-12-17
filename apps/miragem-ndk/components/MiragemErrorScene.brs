sub init()
    m.msg = m.top.findNode("msg")
    m.top.observeField("message", "onMessage")
end sub

sub onMessage()
    if m.msg <> invalid and m.top.message <> invalid then
        m.msg.text = m.top.message
    end if
end sub
