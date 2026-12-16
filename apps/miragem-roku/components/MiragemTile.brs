sub init()
    update()
end sub

sub update()
    k = m.top.findNode("k")
    if k = invalid then return
    k.text = m.top.label
    m.top.findNode("v").text = m.top.value
    m.top.findNode("s").text = m.top.sub
    c = m.top.dotColor
    if c = invalid or c = "" then c = "0x9A8FA3FF"
    m.top.findNode("dot").color = c
end sub
