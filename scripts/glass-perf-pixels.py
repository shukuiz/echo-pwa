"""Compare the actual engine's GL passes from two glass-perf-fixture.cjs recordings.

Uses Mesa EGL (surfaceless) and GLES 2 via ctypes. No browser, image package or display needed.
"""
import argparse
import base64
import ctypes as c
import hashlib
import json
from pathlib import Path

INT, UINT, FLOAT, PTR = c.c_int, c.c_uint, c.c_float, c.c_void_p


def bind(library, symbol, result, *args):
    function = getattr(library, symbol)
    function.restype = result
    function.argtypes = args
    return function


def render(scene):
    egl = c.CDLL("libEGL.so.1")
    gles = c.CDLL("libGLESv2.so.2")

    def gl(name, result, *args):
        return bind(gles, "gl" + name, result, *args)

    w, h = scene["width"], scene["height"]
    display = bind(egl, "eglGetPlatformDisplay", PTR, UINT, PTR, PTR)(0x31DD, None, None)
    assert display and bind(egl, "eglInitialize", UINT, PTR, PTR, PTR)(display, None, None)
    config, count = PTR(), INT()
    # RGBA8 pbuffer, GLES2.
    config_attrs = (INT * 13)(0x3033, 1, 0x3040, 4, 0x3024, 8, 0x3023, 8, 0x3022, 8, 0x3021, 8, 0x3038)
    assert bind(egl, "eglChooseConfig", UINT, PTR, PTR, PTR, INT, PTR)(
        display, config_attrs, c.byref(config), 1, c.byref(count)
    ) and count.value
    surface = bind(egl, "eglCreatePbufferSurface", PTR, PTR, PTR, PTR)(
        display, config, (INT * 5)(0x3057, w, 0x3056, h, 0x3038)
    )
    context = bind(egl, "eglCreateContext", PTR, PTR, PTR, PTR, PTR)(
        display, config, None, (INT * 3)(0x3098, 2, 0x3038)
    )
    make_current = bind(egl, "eglMakeCurrent", UINT, PTR, PTR, PTR, PTR)
    assert surface and context and make_current(display, surface, surface, context)
    try:
        return draw_scene(gl, scene)
    finally:
        make_current(display, None, None, None)
        bind(egl, "eglDestroyContext", UINT, PTR, PTR)(display, context)
        bind(egl, "eglDestroySurface", UINT, PTR, PTR)(display, surface)
        bind(egl, "eglTerminate", UINT, PTR)(display)


def draw_scene(gl, scene):
    def status(handle, kind, pname):
        ok = INT()
        gl("Get" + kind + "iv", None, UINT, UINT, PTR)(handle, pname, c.byref(ok))
        if not ok.value:
            message = c.create_string_buffer(8192)
            gl("Get" + kind + "InfoLog", None, UINT, INT, PTR, PTR)(handle, len(message), None, message)
            raise RuntimeError(message.value.decode())

    programs = []
    for sources in scene["programs"]:
        program = gl("CreateProgram", UINT)()
        for kind, source in sources.items():
            shader = gl("CreateShader", UINT, UINT)(int(kind))
            data = c.c_char_p(source.encode())
            gl("ShaderSource", None, UINT, INT, PTR, PTR)(shader, 1, c.byref(data), None)
            gl("CompileShader", None, UINT)(shader)
            status(shader, "Shader", 0x8B81)
            gl("AttachShader", None, UINT, UINT)(program, shader)
            gl("DeleteShader", None, UINT)(shader)
        gl("BindAttribLocation", None, UINT, UINT, c.c_char_p)(program, 0, b"p")
        gl("LinkProgram", None, UINT)(program)
        status(program, "Program", 0x8B82)
        programs.append(program)

    texture_ids = (UINT * len(scene["textures"]))()
    gl("GenTextures", None, INT, PTR)(len(texture_ids), texture_ids)
    bind_texture = gl("BindTexture", None, UINT, UINT)
    for texture, upload in zip(texture_ids, scene["textures"]):
        if upload is None:
            continue
        width, height, raw = upload
        pixels = base64.b64decode(raw)
        assert len(pixels) == width * height * 4
        bind_texture(0x0DE1, texture)
        for key, value in [(0x2800, 0x2601), (0x2801, 0x2601), (0x2802, 0x812F), (0x2803, 0x812F)]:
            gl("TexParameteri", None, UINT, UINT, INT)(0x0DE1, key, value)
        gl("TexImage2D", None, UINT, INT, INT, INT, INT, INT, UINT, UINT, PTR)(
            0x0DE1, 0, 0x1908, width, height, 0, 0x1908, 0x1401, pixels
        )

    w, h = scene["width"], scene["height"]
    vertices = (FLOAT * 8)(-1, -1, 1, -1, -1, 1, 1, 1)
    gl("EnableVertexAttribArray", None, UINT)(0)
    gl("VertexAttribPointer", None, UINT, INT, UINT, c.c_ubyte, INT, PTR)(0, 2, 0x1406, 0, 0, vertices)
    gl("Viewport", None, INT, INT, INT, INT)(0, 0, w, h)
    gl("Clear", None, UINT)(0x4000)
    assert len(scene["draws"]) >= 2, "Both glass and clock passes must render"
    for draw in scene["draws"]:
        p = programs[draw["program"]]
        gl("UseProgram", None, UINT)(p)
        for unit, index in enumerate(draw["textures"]):
            gl("ActiveTexture", None, UINT)(0x84C0 + unit)
            bind_texture(0x0DE1, texture_ids[index - 1] if index else 0)
        for name, (kind, *values) in draw["uniforms"].items():
            loc = gl("GetUniformLocation", INT, UINT, c.c_char_p)(p, name.encode())
            assert loc >= 0, name
            if kind.endswith("fv"):
                data = (FLOAT * len(values[0]))(*values[0])
                gl("Uniform" + kind, None, INT, INT, PTR)(loc, len(data) // int(kind[0]), data)
            else:
                value_type = FLOAT if kind.endswith("f") else INT
                gl("Uniform" + kind, None, INT, *([value_type] * len(values)))(loc, *values)
        gl("Enable" if draw["blend"] else "Disable", None, UINT)(0x0BE2)
        gl("BlendFuncSeparate", None, UINT, UINT, UINT, UINT)(0x0302, 0x0303, 1, 0x0303)
        scissor = draw["scissor"]
        gl("Enable" if scissor else "Disable", None, UINT)(0x0C11)
        if scissor:
            gl("Scissor", None, INT, INT, INT, INT)(*scissor)
        gl("DrawArrays", None, UINT, INT, INT)(5, 0, 4)
    image = (c.c_ubyte * (w * h * 4))()
    gl("ReadPixels", None, INT, INT, INT, INT, UINT, UINT, PTR)(0, 0, w, h, 0x1908, 0x1401, image)
    assert not gl("GetError", UINT)(), "GLES rejected the recorded frame"
    return bytes(image)


def crop(image, w, h, box):
    x, y, width, height = box
    return b"".join(image[(row * w + x) * 4:(row * w + x + width) * 4]
                    for row in range(h - y - height, h - y))


def compare(before, after):
    w, h = before["width"], before["height"]
    assert (w, h) == (after["width"], after["height"]) == (780, 1688)
    a, b = render(before), render(after)
    boxes = {
        "desktop": (0, 0, w, h),
        "glass clock": (36, 140, 708, 184),
        "chat widget glass": (36, 360, 708, 316),
        "music card glass": (36, 712, 708, 316),
    }
    same = True
    for name, box in boxes.items():
        original, changed = crop(a, w, h, box), crop(b, w, h, box)
        assert any(original[3::4]), f"{name} is empty"
        different = sum(original[i:i + 4] != changed[i:i + 4] for i in range(0, len(original), 4))
        print(f"{name}: {different}/{len(original) // 4} changed pixels; SHA256 {hashlib.sha256(changed).hexdigest()}")
        same &= not different
    return same


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    args = parser.parse_args()
    before, after = (json.loads(file.read_text()) for file in (args.before, args.after))
    print("Still desktop")
    still_matches = compare(before["scene"], after["scene"])
    print("Animated water at a fixed phase")
    animated_matches = compare(before["animatedScene"], after["animatedScene"])
    return 0 if still_matches and animated_matches else 1


if __name__ == "__main__":
    raise SystemExit(main())
