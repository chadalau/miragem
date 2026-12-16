sub init()
    update()
end sub

sub update()
    t = m.top.findNode("title")
    s = m.top.findNode("subtitle")
    if t = invalid then return
    t.text = m.top.title
    s.text = m.top.subtitle

    action = m.top.action
    ab = m.top.findNode("actionBg")
    al = m.top.findNode("actionLabel")
    if action = invalid then action = ""
    if action <> "" then
        ab.visible = true
        al.visible = true
        al.text = action
        t.width = 1050
        s.width = 1050
    else
        ab.visible = false
        al.visible = false
        t.width = 1330
        s.width = 1330
    end if

    acc = m.top.accent
    if acc = invalid or acc = "" then acc = "0x4B3A55FF"
    m.top.findNode("accentBar").color = acc

    f = m.top.focused
    m.top.findNode("halo").visible = f
    bg = m.top.findNode("bg")
    if f then
        bg.color = "0xFFFFFFF2"
        ab.color = "0xFFFFFFFF"
        t.color = "0x372A40FF"
    else
        bg.color = "0xFFFFFF30"
        ab.color = "0xFFFFFFB3"
        t.color = "0x372A40FF"
    end if
end sub
