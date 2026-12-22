// Single-window Bun experiment. Keep SDL and Dawn objects on the calling thread.
#include <SDL3/SDL.h>
#include <webgpu/webgpu_cpp.h>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

using namespace wgpu;
namespace {
struct Host {
    SDL_Window* window = nullptr;
    Instance instance;
    Surface surface;
    Adapter adapter;
    Device device;
    SurfaceConfiguration config;
    std::vector<Buffer> buffers;
    std::vector<RenderPipeline> pipelines;
    CommandEncoder encoder;
    RenderPassEncoder pass;
    Texture target;
    std::string text;
    SDL_Cursor* cursors[2] = {};
};
std::unique_ptr<Host> host;
std::atomic_bool failed;

void error(StringView message) {
    fprintf(stderr, "Dawn: %.*s\n", int(message.length), message.data);
    failed = true;
}

Surface makeSurface(Host& h) {
    auto props = SDL_GetWindowProperties(h.window);
    SurfaceDescriptor desc;
    SurfaceSourceWaylandSurface wl;
    SurfaceSourceXlibWindow x;
    if (!strcmp(SDL_GetCurrentVideoDriver(), "wayland")) {
        wl.display = SDL_GetPointerProperty(props, SDL_PROP_WINDOW_WAYLAND_DISPLAY_POINTER, nullptr);
        wl.surface = SDL_GetPointerProperty(props, SDL_PROP_WINDOW_WAYLAND_SURFACE_POINTER, nullptr);
        desc.nextInChain = &wl;
    } else if (!strcmp(SDL_GetCurrentVideoDriver(), "x11")) {
        x.display = SDL_GetPointerProperty(props, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, nullptr);
        x.window = SDL_GetNumberProperty(props, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0);
        desc.nextInChain = &x;
    } else {
        fprintf(stderr, "Expected SDL wayland or x11 driver\n");
        return {};
    }
    return h.instance.CreateSurface(&desc);
}
}

extern "C" bool window_open() {
    failed = false;
    host = std::make_unique<Host>();
    auto& h = *host;
    if (!SDL_Init(SDL_INIT_VIDEO) ||
        !(h.window = SDL_CreateWindow("Sandblaster / GUI", 760, 500,
            SDL_WINDOW_HIGH_PIXEL_DENSITY | SDL_WINDOW_RESIZABLE))) {
        fprintf(stderr, "SDL: %s\n", SDL_GetError());
        return false;
    }
    SDL_SetWindowMinimumSize(h.window, 400, 340);
    InstanceFeatureName feature = InstanceFeatureName::TimedWaitAny;
    InstanceDescriptor id;
    id.requiredFeatureCount = 1;
    id.requiredFeatures = &feature;
    h.instance = CreateInstance(&id);
    if (!h.instance || !(h.surface = makeSurface(h))) return false;
    RequestAdapterOptions options;
    options.compatibleSurface = h.surface;
    options.backendType = BackendType::Vulkan;
    auto adapter = h.instance.RequestAdapter(&options, CallbackMode::WaitAnyOnly,
        [&h](RequestAdapterStatus status, Adapter a, StringView msg) {
            if (status != RequestAdapterStatus::Success) error(msg);
            else h.adapter = std::move(a);
        });
    if (h.instance.WaitAny(adapter, UINT64_MAX) != WaitStatus::Success || !h.adapter) return false;
    DeviceDescriptor dd;
    dd.SetUncapturedErrorCallback([](const Device&, ErrorType, StringView msg) { error(msg); });
    auto device = h.adapter.RequestDevice(&dd, CallbackMode::WaitAnyOnly,
        [&h](RequestDeviceStatus status, Device d, StringView msg) {
            if (status != RequestDeviceStatus::Success) error(msg);
            else h.device = std::move(d);
        });
    if (h.instance.WaitAny(device, UINT64_MAX) != WaitStatus::Success || !h.device) return false;
    SurfaceCapabilities caps;
    if (h.surface.GetCapabilities(h.adapter, &caps) != Status::Success) return false;
    h.config.device = h.device;
    if (caps.usages & TextureUsage::CopySrc) h.config.usage |= TextureUsage::CopySrc;
    for (size_t i = 0; i < caps.formatCount; ++i) {
        if (caps.formats[i] == TextureFormat::BGRA8Unorm || caps.formats[i] == TextureFormat::RGBA8Unorm) {
            h.config.format = caps.formats[i];
            break;
        }
    }
    printf("SDL3 %s / Dawn Vulkan\n", SDL_GetCurrentVideoDriver());
    return h.config.format != TextureFormat::Undefined;
}

extern "C" void window_close() {
    if (!host) return;
    auto window = host->window;
    for (auto cursor : host->cursors) SDL_DestroyCursor(cursor);
    if (host->config.width) host->surface.Unconfigure();
    host.reset();
    SDL_DestroyWindow(window);
    SDL_Quit();
}

// Wait when idle. Coordinates are logical, the render target size is in pixels.
// A key writes its scancode, SDL_Keymod, whether it repeats and the character it types or 0,
// and the wheel the pointer position and the movement. Typed text (8) and unfinished text of an
// input method (9), which writes the caret in code points or -1, are in window_text().
extern "C" int window_event(float* out, int timeout) {
    SDL_Event e;
    if (!SDL_WaitEventTimeout(&e, timeout)) return 0;
    switch (e.type) {
        case SDL_EVENT_QUIT: case SDL_EVENT_WINDOW_CLOSE_REQUESTED: return -1;
        case SDL_EVENT_WINDOW_RESIZED: case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
        case SDL_EVENT_WINDOW_EXPOSED: case SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED: return 1;
        case SDL_EVENT_MOUSE_MOTION: out[0] = e.motion.x; out[1] = e.motion.y; return 2;
        case SDL_EVENT_MOUSE_BUTTON_DOWN: case SDL_EVENT_MOUSE_BUTTON_UP:
            if (e.button.button != SDL_BUTTON_LEFT) return 0;
            out[0] = e.button.x; out[1] = e.button.y;
            return e.type == SDL_EVENT_MOUSE_BUTTON_DOWN ? 3 : 4;
        case SDL_EVENT_WINDOW_MOUSE_LEAVE: case SDL_EVENT_WINDOW_FOCUS_LOST: return 5;
        case SDL_EVENT_MOUSE_WHEEL:
            out[0] = e.wheel.mouse_x; out[1] = e.wheel.mouse_y; out[2] = e.wheel.x; out[3] = e.wheel.y;
            return 7;
        case SDL_EVENT_KEY_DOWN: {
            auto key = SDL_GetKeyFromScancode(e.key.scancode, e.key.mod, false);
            bool typed = key >= ' ' && key != SDLK_DELETE && key < SDLK_EXTENDED_MASK;
            out[0] = e.key.scancode; out[1] = e.key.mod; out[2] = e.key.repeat; out[3] = typed ? key : 0;
            return 6;
        }
        case SDL_EVENT_TEXT_INPUT: host->text = e.text.text; return 8;
        case SDL_EVENT_TEXT_EDITING: host->text = e.edit.text; out[0] = e.edit.start; return 9;
    }
    return 0;
}

// Text of the last text event or paste, in UTF-8.
extern "C" const char* window_text() { return host->text.c_str(); }

// Text events arrive only while typing. The caret is x, y, width and height, or null to stop.
extern "C" void window_typing(const float* caret) {
    auto window = host->window;
    if (!caret) {
        if (SDL_TextInputActive(window)) SDL_StopTextInput(window);
        return;
    }
    SDL_Rect area{int(caret[0]), int(caret[1]), int(caret[2]), int(caret[3])};
    SDL_SetTextInputArea(window, &area, 0);
    if (!SDL_TextInputActive(window)) SDL_StartTextInput(window);
}

extern "C" void window_copy(const char* text) { SDL_SetClipboardText(text); }

// Leaves the text of the clipboard in window_text().
extern "C" void window_paste() {
    auto text = SDL_GetClipboardText();
    host->text = text;
    SDL_free(text);
}

extern "C" void window_cursor(bool text) {
    auto& cursor = host->cursors[text];
    if (!cursor) cursor = SDL_CreateSystemCursor(text ? SDL_SYSTEM_CURSOR_TEXT : SDL_SYSTEM_CURSOR_DEFAULT);
    if (SDL_GetCursor() != cursor) SDL_SetCursor(cursor);
}

extern "C" bool window_resize(int w, int h) {
    return SDL_SetWindowSize(host->window, w, h) && SDL_SyncWindow(host->window);
}

extern "C" int window_buffer(uint32_t size, bool uniform) {
    BufferDescriptor desc;
    desc.size = size;
    desc.usage = BufferUsage::CopyDst | (uniform ? BufferUsage::Uniform : BufferUsage::Storage);
    host->buffers.push_back(host->device.CreateBuffer(&desc));
    return int(host->buffers.size()) - 1;
}

extern "C" bool window_write(uint32_t id, const void* data, uint32_t size) {
    if (id >= host->buffers.size() || size > host->buffers[id].GetSize()) return false;
    host->device.GetQueue().WriteBuffer(host->buffers[id], 0, data, size);
    return !failed;
}

extern "C" int window_pipeline(const char* code, uint32_t size) {
    ShaderSourceWGSL wgsl;
    wgsl.code = StringView(code, size);
    ShaderModuleDescriptor desc;
    desc.nextInChain = &wgsl;
    auto module = host->device.CreateShaderModule(&desc);
    BlendState blend;
    blend.color.dstFactor = blend.alpha.dstFactor = BlendFactor::OneMinusSrcAlpha;
    ColorTargetState target;
    target.format = host->config.format;
    target.blend = &blend;
    FragmentState fragment;
    fragment.module = module;
    fragment.targetCount = 1;
    fragment.targets = &target;
    RenderPipelineDescriptor pipeline;
    pipeline.vertex.module = module;
    pipeline.fragment = &fragment;
    host->pipelines.push_back(host->device.CreateRenderPipeline(&pipeline));
    return failed ? -1 : int(host->pipelines.size()) - 1;
}

extern "C" int window_begin(float* size, float gray) {
    auto& h = *host;
    h.instance.ProcessEvents();
    if (failed) return -1;
    int w, height, pw, ph;
    if (!SDL_GetWindowSize(h.window, &w, &height) ||
        !SDL_GetWindowSizeInPixels(h.window, &pw, &ph)) return -1;
    if (!pw || !ph || !w || !height || (SDL_GetWindowFlags(h.window) & SDL_WINDOW_MINIMIZED)) return 0;
    size[0] = w; size[1] = height; size[2] = pw; size[3] = ph;
    if (h.config.width != uint32_t(pw) || h.config.height != uint32_t(ph)) {
        h.config.width = pw;
        h.config.height = ph;
        h.surface.Configure(&h.config);
    }
    SurfaceTexture frame;
    h.surface.GetCurrentTexture(&frame);
    using Status = SurfaceGetCurrentTextureStatus;
    if (frame.status == Status::Timeout) return 0;
    if (frame.status == Status::Outdated || frame.status == Status::Lost) {
        if (frame.status == Status::Lost && !(h.surface = makeSurface(h))) return -1;
        h.config.width = 0;
        return 0;
    }
    if (frame.status != Status::SuccessOptimal && frame.status != Status::SuccessSuboptimal) return -1;
    RenderPassColorAttachment color;
    h.target = frame.texture;
    color.view = h.target.CreateView();
    color.loadOp = LoadOp::Clear;
    color.storeOp = StoreOp::Store;
    color.clearValue = {gray, gray, gray + 0.02, 1};
    RenderPassDescriptor pass;
    pass.colorAttachmentCount = 1;
    pass.colorAttachments = &color;
    h.encoder = h.device.CreateCommandEncoder();
    h.pass = h.encoder.BeginRenderPass(&pass);
    return 1;
}

extern "C" bool window_draw(uint32_t pipeline, const uint32_t* ids, uint32_t count, uint32_t instances, uint32_t first) {
    auto& h = *host;
    if (pipeline >= h.pipelines.size() || count > 16) return false;
    BindGroupEntry entries[16];
    for (uint32_t i = 0; i < count; ++i) {
        if (ids[i] >= h.buffers.size()) return false;
        entries[i].binding = i;
        entries[i].buffer = h.buffers[ids[i]];
    }
    auto& p = h.pipelines[pipeline];
    BindGroupDescriptor group;
    group.layout = p.GetBindGroupLayout(0);
    group.entryCount = count;
    group.entries = entries;
    h.pass.SetPipeline(p);
    h.pass.SetBindGroup(0, h.device.CreateBindGroup(&group));
    h.pass.Draw(6, instances, 0, first);
    return !failed;
}

// Optional readback for the native smoke test. Never capture the desktop.
extern "C" bool window_present(const char* snapshot) {
    auto& h = *host;
    h.pass.End();
    Buffer readback;
    uint32_t stride = (h.config.width * 4 + 255) & ~255u;
    if (snapshot) {
        if (!(h.config.usage & TextureUsage::CopySrc)) return false;
        BufferDescriptor desc;
        desc.size = size_t(stride) * h.config.height;
        desc.usage = BufferUsage::CopyDst | BufferUsage::MapRead;
        readback = h.device.CreateBuffer(&desc);
        TexelCopyTextureInfo src;
        src.texture = h.target;
        TexelCopyBufferInfo dst;
        dst.buffer = readback;
        dst.layout.bytesPerRow = stride;
        Extent3D extent{h.config.width, h.config.height, 1};
        h.encoder.CopyTextureToBuffer(&src, &dst, &extent);
    }
    auto cmd = h.encoder.Finish();
    h.device.GetQueue().Submit(1, &cmd);
    h.pass = nullptr;
    h.encoder = nullptr;
    h.target = nullptr;
    if (h.surface.Present() != Status::Success || failed) return false;
    if (!snapshot) return true;
    auto ready = readback.MapAsync(MapMode::Read, 0, readback.GetSize(), CallbackMode::WaitAnyOnly,
        [](MapAsyncStatus status, StringView msg) {
            if (status != MapAsyncStatus::Success) error(msg);
        });
    if (h.instance.WaitAny(ready, UINT64_MAX) != WaitStatus::Success || failed) return false;
    auto format = h.config.format == TextureFormat::BGRA8Unorm ? SDL_PIXELFORMAT_BGRA32 : SDL_PIXELFORMAT_RGBA32;
    auto image = SDL_CreateSurfaceFrom(h.config.width, h.config.height, format,
        const_cast<void*>(readback.GetConstMappedRange()), stride);
    bool ok = image && SDL_SavePNG(image, snapshot);
    SDL_DestroySurface(image);
    readback.Unmap();
    return ok;
}
