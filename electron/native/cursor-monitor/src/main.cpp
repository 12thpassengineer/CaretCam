#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <iomanip>
#include <string>
#include <thread>
#include <atomic>
#include <unordered_map>
#include <unordered_set>
#include <condition_variable>
#include <mutex>

#include "caret_locator.h"

static std::atomic<bool> g_running{true};

// Both threads report on stdout, so lines are written whole.
static std::mutex g_outputMutex;
static void writeLine(const std::string& line) {
    std::lock_guard<std::mutex> lock(g_outputMutex);
    std::cout << line << std::endl;
}

static std::mutex g_caretMutex;
static std::condition_variable g_caretRequested;
static std::string g_caretRequest;

// Answers "caret <id>" with "CARET:<id>:<left>,<top>,<width>,<height>:<method>" or
// "CARET:<id>:none". Asking another app can be slow, so only the latest request counts.
static void caretWorker() {
    SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return;
    CaretLocator locator;
    while (true) {
        std::string id;
        {
            std::unique_lock<std::mutex> lock(g_caretMutex);
            g_caretRequested.wait(lock, [] { return !g_caretRequest.empty(); });
            id.swap(g_caretRequest);
        }
        RECT rect{};
        const char* method = locator.locate(rect);
        std::string line = "CARET:" + id + ":";
        if (method) {
            line += std::to_string(rect.left) + "," + std::to_string(rect.top) + "," +
                std::to_string(std::max<LONG>(0, rect.right - rect.left)) + "," +
                std::to_string(std::max<LONG>(0, rect.bottom - rect.top)) + ":" + method;
        } else {
            line += "none";
        }
        writeLine(line);
    }
}

static void stdinListener() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line == "stop") {
            g_running.store(false);
            return;
        }
        if (line.rfind("caret ", 0) == 0) {
            const std::string id = line.substr(6);
            if (id.empty() || id.size() > 18 ||
                id.find_first_not_of("0123456789") != std::string::npos) continue;
            {
                std::lock_guard<std::mutex> lock(g_caretMutex);
                g_caretRequest = id;
            }
            g_caretRequested.notify_one();
        }
    }
    g_running.store(false);
}

static bool windowBounds(HWND window, RECT& rect) {
    if (!IsWindowVisible(window) || IsIconic(window)) return false;
    if (DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, &rect, sizeof(rect)) != S_OK &&
        !GetWindowRect(window, &rect)) return false;
    return rect.right > rect.left && rect.bottom > rect.top;
}

// WS_EX_TRANSPARENT alone controls paint order. Layered windows with both
// styles pass mouse input through to the windows underneath.
static bool isClickThroughWindow(HWND window) {
    constexpr LONG_PTR clickThroughStyles = WS_EX_LAYERED | WS_EX_TRANSPARENT;
    return (GetWindowLongPtrW(window, GWL_EXSTYLE) & clickThroughStyles) == clickThroughStyles;
}

static bool isPickableWindow(HWND window) {
    if (isClickThroughWindow(window)) return false;
    DWORD cloaked = 0;
    if (DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked)) == S_OK &&
        cloaked != 0) return false;
    return true;
}

static void printBounds(const RECT& rect) {
    std::cout << "\"x\":" << rect.left << ",\"y\":" << rect.top
              << ",\"width\":" << rect.right - rect.left
              << ",\"height\":" << rect.bottom - rect.top;
}

int main(int argc, char* argv[]) {
    std::setvbuf(stdout, nullptr, _IONBF, 0);

    if (argc > 1) {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        const std::string command = argv[1];
        if (command == "--desktop-wallpaper" && argc == 2) {
            wchar_t wallpaper[32768]{};
            if (!SystemParametersInfoW(SPI_GETDESKWALLPAPER, 32768, wallpaper, 0)) return 1;
            const int length = lstrlenW(wallpaper);
            if (length == 0) {
                std::cout << "\"\"\n";
                return 0;
            }
            const int bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wallpaper,
                length, nullptr, 0, nullptr, nullptr);
            if (bytes <= 0) return 1;
            std::string utf8(bytes, '\0');
            if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wallpaper,
                length, utf8.data(), bytes, nullptr, nullptr)) return 1;
            std::cout << std::quoted(utf8) << '\n';
            return 0;
        }
        if (command == "--window-bounds" && argc == 3) {
            try {
                size_t consumed = 0;
                const auto handle = std::stoull(argv[2], &consumed);
                if (consumed != std::string(argv[2]).size() || handle == 0) return 1;
                RECT rect{};
                if (!windowBounds(reinterpret_cast<HWND>(static_cast<uintptr_t>(handle)), rect)) {
                    std::cout << "null\n";
                } else {
                    std::cout << '{'; printBounds(rect); std::cout << "}\n";
                }
                return 0;
            } catch (...) { return 1; }
        }
        // Top-level windows that clicks pass straight through. The source list drops
        // them: they are overlays (GPU vendors, PowerToys, call banners), not apps.
        if (command == "--list-click-through-windows" && argc == 2) {
            std::unordered_set<HWND> seen;
            bool first = true;
            std::cout << '[';
            for (HWND window = GetTopWindow(nullptr); window && seen.insert(window).second;
                 window = GetWindow(window, GW_HWNDNEXT)) {
                if (!IsWindowVisible(window)) continue;
                if (!isClickThroughWindow(window)) continue;
                if (!first) std::cout << ',';
                first = false;
                std::cout << reinterpret_cast<uintptr_t>(window);
            }
            std::cout << "]\n";
            return 0;
        }
        if (command == "--list-windows" && argc == 2) {
            std::unordered_set<HWND> seen;
            bool first = true;
            std::cout << '[';
            for (HWND window = GetTopWindow(nullptr); window && seen.insert(window).second;
                 window = GetWindow(window, GW_HWNDNEXT)) {
                RECT rect{};
                if (!windowBounds(window, rect) || !isPickableWindow(window)) continue;
                DWORD ownerPid = 0;
                GetWindowThreadProcessId(window, &ownerPid);
                if (!first) std::cout << ',';
                first = false;
                std::cout << "{\"id\":" << reinterpret_cast<uintptr_t>(window)
                          << ",\"ownerPid\":" << ownerPid << ',';
                printBounds(rect); std::cout << '}';
            }
            std::cout << "]\n";
            return 0;
        }
        return 1;
    }

    std::unordered_map<HCURSOR, std::string> cursorMap;
    cursorMap[LoadCursor(NULL, IDC_ARROW)]    = "arrow";
    cursorMap[LoadCursor(NULL, IDC_IBEAM)]    = "text";
    cursorMap[LoadCursor(NULL, IDC_HAND)]     = "pointer";
    cursorMap[LoadCursor(NULL, IDC_CROSS)]    = "crosshair";
    cursorMap[LoadCursor(NULL, IDC_NO)]       = "not-allowed";
    cursorMap[LoadCursor(NULL, IDC_SIZEWE)]   = "resize-ew";
    cursorMap[LoadCursor(NULL, IDC_SIZENS)]   = "resize-ns";
    cursorMap[LoadCursor(NULL, IDC_SIZEALL)]  = "move";
    cursorMap[LoadCursor(NULL, IDC_SIZENWSE)] = "resize-nwse";
    cursorMap[LoadCursor(NULL, IDC_SIZENESW)] = "resize-nesw";
    cursorMap[LoadCursor(NULL, IDC_WAIT)]     = "arrow";
    cursorMap[LoadCursor(NULL, IDC_APPSTARTING)] = "arrow";

    std::thread listener(stdinListener);
    listener.detach();
    std::thread(caretWorker).detach();

    std::string lastType;

    while (g_running.load()) {
        CURSORINFO ci = {};
        ci.cbSize = sizeof(ci);

        if (GetCursorInfo(&ci) && (ci.flags & CURSOR_SHOWING)) {
            auto it = cursorMap.find(ci.hCursor);
            std::string type = (it != cursorMap.end()) ? it->second : "arrow";

            if (type != lastType) {
                lastType = type;
                writeLine("STATE:" + type);
            }
        }

        Sleep(50);
    }

    // The detached workers may be inside another app's accessibility code.
    // Skip global teardown instead of racing with them.
    std::cout.flush();
    TerminateProcess(GetCurrentProcess(), 0);
    return 0;
}
