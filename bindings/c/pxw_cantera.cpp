/*
 * Native adapter implementation for the real Cantera 3.2.0 stdio bridge.
 * POSIX process management (pipe/fork/execvp), newline-delimited JSON,
 * per-request timeout, non-blocking stderr capture, error propagation.
 * No sockets; no physics fallback.
 */
#include "pxw_cantera.h"

#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <string>

#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>

namespace {

const char* kDefaultPython =
    "/mnt/d/TEMP/chem-venv/bin/python";
const char* kDefaultBridge =
    "/mnt/d/temp/opencode/chem-full-lane-b/bindings/cantera/pxw_cantera_bridge.py";

char* dup_cstr(const std::string& s) {
    char* p = static_cast<char*>(std::malloc(s.size() + 1));
    if (p) {
        std::memcpy(p, s.c_str(), s.size() + 1);
    }
    return p;
}

void set_error(char** out_error, const char* msg) {
    if (out_error) {
        *out_error = dup_cstr(msg ? msg : "unknown error");
    }
}

void set_nonblocking(int fd) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags >= 0) {
        fcntl(fd, F_SETFL, flags | O_NONBLOCK);
    }
}

void sleep_ms(long ms) {
    struct timespec ts;
    ts.tv_sec = ms / 1000;
    ts.tv_nsec = (ms % 1000) * 1000000L;
    nanosleep(&ts, nullptr);
}

}  // namespace

struct PxwCantera {
    pid_t pid;
    int in_fd;   /* parent writes child stdin */
    int out_fd;  /* parent reads child stdout */
    int err_fd;  /* parent reads child stderr */
    int timeout_ms;
    std::string version;
    std::string stderr_buf;
};

extern "C" void pxw_cantera_free_string(char* s) {
    std::free(s);
}

extern "C" const char* pxw_cantera_adapter_version(void) {
    return "1.0.0";
}

extern "C" const char* pxw_cantera_version(const PxwCantera* h) {
    return h ? h->version.c_str() : "";
}

extern "C" int pxw_cantera_child_pid(const PxwCantera* h) {
    return h ? static_cast<int>(h->pid) : -1;
}

extern "C" const char* pxw_cantera_stderr(const PxwCantera* h) {
    return h ? h->stderr_buf.c_str() : "";
}

namespace {

/* Drain whatever the child has written to stderr without blocking. */
void drain_stderr(PxwCantera* h) {
    if (!h || h->err_fd < 0) {
        return;
    }
    char buf[4096];
    for (;;) {
        ssize_t n = read(h->err_fd, buf, sizeof(buf));
        if (n > 0) {
            h->stderr_buf.append(buf, static_cast<size_t>(n));
            continue;                       /* drain any remaining bytes */
        }
        if (n == 0) {
            return;                         /* clean EOF */
        }
        if (errno == EINTR) {
            continue;                       /* transient signal */
        }
        /* EAGAIN (empty non-blocking pipe) or real error: stop.  NEVER spin
         * here: a non-blocking read on an empty pipe returns EAGAIN at once,
         * so looping on it would busy-loop at 100% CPU forever. */
        return;
    }
}

/* Read one '\n'-terminated line from child stdout with a hard timeout.
 * Returns 0 on a complete line, -2 on timeout, -4 on clean EOF with no data,
 * -1 on I/O error, -3 on an oversized response. */
int read_line(PxwCantera* h, std::string& line, int timeout_ms) {
    line.clear();
    const size_t kMax = 16u * 1024u * 1024u;
    for (;;) {
        struct pollfd pfd;
        pfd.fd = h->out_fd;
        pfd.events = POLLIN;
        pfd.revents = 0;
        int pr = poll(&pfd, 1, timeout_ms);
        if (pr < 0) {
            if (errno == EINTR) {
                continue;
            }
            return -1;
        }
        if (pr == 0) {
            return -2;
        }
        char buf[8192];
        ssize_t n = read(h->out_fd, buf, sizeof(buf));
        if (n > 0) {
            line.append(buf, static_cast<size_t>(n));
            if (line.size() > kMax) {
                return -3;
            }
            if (line.find('\n') != std::string::npos) {
                return 0;
            }
            /* Partial line: loop; poll() returns immediately if more is ready. */
            continue;
        }
        if (n == 0) {
            return line.empty() ? -4 : 0;
        }
        if (errno == EINTR || errno == EAGAIN) {
            continue;
        }
        return -1;
    }
}

/* Extract an unescaped string value for a simple JSON key. */
bool extract_string(const std::string& json, const char* key, std::string& out) {
    std::string needle = "\"";
    needle += key;
    needle += "\":\"";
    size_t pos = json.find(needle);
    if (pos == std::string::npos) {
        return false;
    }
    size_t start = pos + needle.size();
    size_t end = json.find('"', start);
    if (end == std::string::npos) {
        return false;
    }
    out = json.substr(start, end - start);
    return true;
}

}  // namespace

extern "C" int pxw_cantera_request(PxwCantera* h, const char* request_json,
                                   PxwCanteraResult* out) {
    if (!h || !request_json || !out) {
        return -1;
    }
    out->json = nullptr;
    out->ok = 0;
    out->error = nullptr;

    std::string payload(request_json);
    payload += '\n';
    size_t offset = 0;
    while (offset < payload.size()) {
        ssize_t w = write(h->in_fd, payload.data() + offset, payload.size() - offset);
        if (w > 0) {
            offset += static_cast<size_t>(w);
            continue;
        }
        if (w < 0 && errno == EINTR) {
            continue;
        }
        set_error(&out->error, "write to bridge stdin failed");
        drain_stderr(h);
        return -1;
    }

    std::string line;
    int rc = read_line(h, line, h->timeout_ms);
    if (rc != 0) {
        const char* msg = (rc == -2) ? "bridge request timed out"
                        : (rc == -4) ? "bridge closed stdout"
                        : (rc == -3) ? "bridge response too large"
                                     : "bridge read error";
        set_error(&out->error, msg);
        drain_stderr(h);
        return -1;
    }

    while (!line.empty() && (line.back() == '\n' || line.back() == '\r')) {
        line.pop_back();
    }
    out->json = dup_cstr(line);
    out->ok = (line.find("\"ok\":true") != std::string::npos) ? 1 : 0;
    drain_stderr(h);
    return 0;
}

extern "C" PxwCantera* pxw_cantera_open(const PxwCanteraConfig* cfg,
                                        char** out_error) {
    if (out_error) {
        *out_error = nullptr;
    }
    const char* python = (cfg && cfg->python) ? cfg->python : kDefaultPython;
    const char* bridge = (cfg && cfg->bridge) ? cfg->bridge : kDefaultBridge;
    int timeout = (cfg && cfg->timeout_ms > 0) ? cfg->timeout_ms : 15000;

    /* A polite shutdown may already have caused the child to exit before
     * pxw_cantera_close sends its own shutdown request.  Writing to that
     * closed pipe must return EPIPE, not terminate the process via SIGPIPE. */
    signal(SIGPIPE, SIG_IGN);

    int in_pipe[2], out_pipe[2], err_pipe[2];
    if (pipe(in_pipe) != 0 || pipe(out_pipe) != 0 || pipe(err_pipe) != 0) {
        set_error(out_error, "pipe() failed");
        return nullptr;
    }

    pid_t pid = fork();
    if (pid < 0) {
        set_error(out_error, "fork() failed");
        close(in_pipe[0]); close(in_pipe[1]);
        close(out_pipe[0]); close(out_pipe[1]);
        close(err_pipe[0]); close(err_pipe[1]);
        return nullptr;
    }
    if (pid == 0) {
        /* Child: wire stdio to pipes, export config, exec pinned interpreter. */
        dup2(in_pipe[0], STDIN_FILENO);
        dup2(out_pipe[1], STDOUT_FILENO);
        dup2(err_pipe[1], STDERR_FILENO);
        close(in_pipe[0]); close(in_pipe[1]);
        close(out_pipe[0]); close(out_pipe[1]);
        close(err_pipe[0]); close(err_pipe[1]);
        if (cfg && cfg->oracle) {
            setenv("PXW_CANTERA_ORACLE", cfg->oracle, 1);
        }
        if (cfg && cfg->transport) {
            setenv("PXW_CANTERA_TRANSPORT", cfg->transport, 1);
        }
        char* argv[3];
        argv[0] = const_cast<char*>(python);
        argv[1] = const_cast<char*>(bridge);
        argv[2] = nullptr;
        execvp(python, argv);
        std::fprintf(stderr, "pxw_cantera: execvp failed: %s\n", std::strerror(errno));
        _exit(127);
    }

    /* Parent: close unused ends, enable non-blocking reads. */
    close(in_pipe[0]);
    close(out_pipe[1]);
    close(err_pipe[1]);
    set_nonblocking(out_pipe[0]);
    set_nonblocking(err_pipe[0]);

    PxwCantera* h = new PxwCantera();
    h->pid = pid;
    h->in_fd = in_pipe[1];
    h->out_fd = out_pipe[0];
    h->err_fd = err_pipe[0];
    h->timeout_ms = timeout;

    /* Handshake: confirm the live child really is Cantera 3.2.0. */
    PxwCanteraResult r;
    r.json = nullptr; r.ok = 0; r.error = nullptr;
    if (pxw_cantera_request(h, "{\"cmd\":\"ping\"}", &r) != 0) {
        set_error(out_error, r.error ? r.error : "Cantera ping failed");
        pxw_cantera_free_string(r.json);
        pxw_cantera_free_string(r.error);
        pxw_cantera_close(h);
        return nullptr;
    }
    const bool version_ok = (r.ok != 0 && r.json &&
                             std::strstr(r.json, "3.2.0") != nullptr);
    std::string extracted;
    if (version_ok && r.json) {
        extract_string(r.json, "cantera_version", extracted);
    }
    if (!version_ok) {
        set_error(out_error, "handshake did not confirm Cantera 3.2.0");
        pxw_cantera_free_string(r.json);
        pxw_cantera_free_string(r.error);
        pxw_cantera_close(h);
        return nullptr;
    }
    h->version = extracted.empty() ? std::string("3.2.0") : extracted;
    pxw_cantera_free_string(r.json);
    pxw_cantera_free_string(r.error);
    return h;
}

extern "C" void pxw_cantera_close(PxwCantera* h) {
    if (!h) {
        return;
    }
    /* Polite shutdown; ignore errors (child may already be gone). */
    PxwCanteraResult r;
    r.json = nullptr; r.ok = 0; r.error = nullptr;
    if (pxw_cantera_request(h, "{\"cmd\":\"shutdown\"}", &r) == 0) {
        pxw_cantera_free_string(r.json);
        pxw_cantera_free_string(r.error);
    } else {
        pxw_cantera_free_string(r.json);
        pxw_cantera_free_string(r.error);
    }

    if (h->in_fd >= 0) { close(h->in_fd); h->in_fd = -1; }
    if (h->out_fd >= 0) { close(h->out_fd); h->out_fd = -1; }
    if (h->err_fd >= 0) { close(h->err_fd); h->err_fd = -1; }

    if (h->pid > 0) {
        int status = 0;
        for (int i = 0; i < 20; ++i) {
            pid_t w = waitpid(h->pid, &status, WNOHANG);
            if (w == h->pid || w < 0) {
                break;
            }
            sleep_ms(50);
        }
        pid_t w = waitpid(h->pid, &status, WNOHANG);
        if (w == 0) {
            kill(h->pid, SIGKILL);
            waitpid(h->pid, &status, 0);
        }
        h->pid = -1;
    }
    delete h;
}
