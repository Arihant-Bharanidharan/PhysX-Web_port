/*
 * Functional integration gate for the real Cantera 3.2.0 native adapter.
 *
 * Prints PHYSX_CANTERA_INTEGRATION_PASS and exits 0 ONLY after every check
 * has observed genuine, executed Cantera output through the native adapter
 * (a child process running the real Cantera engine over stdio NDJSON).
 * Any failure prints PHYSX_CANTERA_INTEGRATION_FAIL and exits 1.
 */
#include "pxw_cantera.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

namespace {

struct JVal {
    enum Type { NUL, BOOL, NUM, STR, ARR, OBJ } type = NUL;
    bool b = false;
    double num = 0.0;
    std::string str;
    std::vector<JVal> arr;
    std::map<std::string, JVal> obj;

    const JVal* get(const char* key) const {
        std::string k(key);
        std::map<std::string, JVal>::const_iterator it = obj.find(k);
        return it == obj.end() ? nullptr : &it->second;
    }
};

/* Small strict-enough recursive-descent JSON parser for bridge responses. */
struct JParser {
    const std::string& s;
    size_t i = 0;

    void ws() {
        while (i < s.size() &&
               (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) {
            ++i;
        }
    }
    bool consume(const char* lit) {
        size_t n = std::strlen(lit);
        if (s.compare(i, n, lit) != 0) return false;
        i += n;
        return true;
    }
    bool parse_str(std::string& out) {
        if (i >= s.size() || s[i] != '"') return false;
        ++i;
        out.clear();
        while (i < s.size()) {
            char c = s[i++];
            if (c == '"') return true;
            if (c == '\\') {
                if (i >= s.size()) return false;
                char e = s[i++];
                switch (e) {
                    case '"': out += '"'; break;
                    case '\\': out += '\\'; break;
                    case '/': out += '/'; break;
                    case 'b': out += '\b'; break;
                    case 'f': out += '\f'; break;
                    case 'n': out += '\n'; break;
                    case 'r': out += '\r'; break;
                    case 't': out += '\t'; break;
                    case 'u':
                        if (i + 4 > s.size()) return false;
                        i += 4; out += '?'; break;
                    default: return false;
                }
            } else {
                out += c;
            }
        }
        return false;
    }
    bool parse_num(JVal& v) {
        size_t start = i;
        if (i < s.size() && (s[i] == '-' || s[i] == '+')) ++i;
        while (i < s.size() &&
               ((s[i] >= '0' && s[i] <= '9') || s[i] == '.' ||
                s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) {
            ++i;
        }
        if (start == i) return false;
        v.type = JVal::NUM;
        v.num = std::strtod(s.substr(start, i - start).c_str(), nullptr);
        return true;
    }
    bool parse(JVal& v) {
        ws();
        if (i >= s.size()) return false;
        char c = s[i];
        if (c == '{') return parse_obj(v);
        if (c == '[') return parse_arr(v);
        if (c == '"') { v.type = JVal::STR; return parse_str(v.str); }
        if (c == 't') { v.type = JVal::BOOL; v.b = true; return consume("true"); }
        if (c == 'f') { v.type = JVal::BOOL; v.b = false; return consume("false"); }
        if (c == 'n') { v.type = JVal::NUL; return consume("null"); }
        return parse_num(v);
    }
    bool parse_arr(JVal& v) {
        v.type = JVal::ARR;
        ++i; ws();
        if (i < s.size() && s[i] == ']') { ++i; return true; }
        while (i < s.size()) {
            JVal e;
            if (!parse(e)) return false;
            v.arr.push_back(e);
            ws();
            if (i < s.size() && s[i] == ',') { ++i; ws(); continue; }
            if (i < s.size() && s[i] == ']') { ++i; return true; }
            return false;
        }
        return false;
    }
    bool parse_obj(JVal& v) {
        v.type = JVal::OBJ;
        ++i; ws();
        if (i < s.size() && s[i] == '}') { ++i; return true; }
        while (i < s.size()) {
            std::string key;
            if (!parse_str(key)) return false;
            ws();
            if (i >= s.size() || s[i] != ':') return false;
            ++i;
            JVal e;
            if (!parse(e)) return false;
            v.obj[key] = e;
            ws();
            if (i < s.size() && s[i] == ',') { ++i; ws(); continue; }
            if (i < s.size() && s[i] == '}') { ++i; return true; }
            return false;
        }
        return false;
    }
};

int g_checks = 0;
int g_failures = 0;

void report(const char* name, bool ok, const char* detail) {
    ++g_checks;
    if (!ok) ++g_failures;
    std::printf("CHECK %-28s %s  %s\n", name, ok ? "PASS" : "FAIL",
                detail ? detail : "");
    std::fflush(stdout);
}

bool near(double a, double b, double reltol) {
    double denom = std::fabs(b) > 1e-300 ? std::fabs(b) : 1.0;
    return std::fabs(a - b) / denom <= reltol;
}

bool send_request(PxwCantera* h, const std::string& req, JVal& v,
                  std::string& raw) {
    PxwCanteraResult r;
    r.json = nullptr; r.ok = 0; r.error = nullptr;
    int rc = pxw_cantera_request(h, req.c_str(), &r);
    bool good = (rc == 0 && r.json != nullptr);
    if (good) {
        raw = r.json;
        JParser p{raw, 0};
        good = p.parse(v) && v.type == JVal::OBJ;
    }
    if (r.error) {
        std::printf("  transport error: %s\n", r.error);
    }
    pxw_cantera_free_string(r.json);
    pxw_cantera_free_string(r.error);
    return good;
}

const JVal* field(const JVal& v, const char* key) { return v.get(key); }
bool is_true(const JVal* v) { return v && v->type == JVal::BOOL && v->b; }
bool is_num(const JVal* v) { return v && v->type == JVal::NUM; }
bool is_str(const JVal* v) { return v && v->type == JVal::STR; }
bool is_arr(const JVal* v) { return v && v->type == JVal::ARR; }
double num(const JVal* v) { return is_num(v) ? v->num : std::nan(""); }
std::string str(const JVal* v) { return is_str(v) ? v->str : std::string(); }

const char* REACTOR_KINDS[] = {
    "const-volume", "const-pressure", "cstr", "plug-flow", "network"
};

}  // namespace

int main() {
    std::printf("=== PHYSX CANTERA NATIVE INTEGRATION GATE ===\n");
    std::printf("adapter version: %s\n", pxw_cantera_adapter_version());

    PxwCanteraConfig cfg;
    std::memset(&cfg, 0, sizeof(cfg));
    cfg.python = "/mnt/d/TEMP/chem-venv/bin/python";
    cfg.bridge = "/mnt/d/temp/opencode/chem-full-lane-b/bindings/cantera/pxw_cantera_bridge.py";
    cfg.oracle = "/mnt/d/temp/chem-native/gri30_chemkin.yaml";
    cfg.transport = "/mnt/d/TEMP/chem-native-cantera/gri30_chemkin_transport.yaml";
    cfg.timeout_ms = 20000;

    char* open_error = nullptr;
    PxwCantera* h = pxw_cantera_open(&cfg, &open_error);
    if (!h) {
        std::printf("OPEN_FAIL: %s\n", open_error ? open_error : "unknown");
        pxw_cantera_free_string(open_error);
        std::printf("PHYSX_CANTERA_INTEGRATION_FAIL\n");
        return 1;
    }
    std::printf("child pid=%d  cantera=%s\n", pxw_cantera_child_pid(h),
                pxw_cantera_version(h));
    std::printf("\n");

    JVal v;
    std::string raw;

    /* 1. ping: live child, real version. */
    bool ok = send_request(h, "{\"cmd\":\"ping\"}", v, raw);
    bool ping_ok = ok && is_true(field(v, "ok")) &&
                   str(field(v, "cantera_version")) == "3.2.0" &&
                   str(field(v, "bridge")).find("pxw_cantera_bridge.py") != std::string::npos;
    report("ping/live-cantera", ping_ok, "child executed Cantera 3.2.0");

    /* 2. metadata: exact GRI-Mech 3.0 mechanism and digests. */
    ok = send_request(h, "{\"cmd\":\"metadata\"}", v, raw);
    const JVal* oracle_digest = field(v, "oracle_sha256");
    bool md_ok = ok && is_true(field(v, "ok")) &&
                 num(field(v, "n_species")) == 53 &&
                 num(field(v, "n_reactions")) == 325 &&
                 num(field(v, "oracle_n_species")) == 53 &&
                 num(field(v, "oracle_n_reactions")) == 325 &&
                 str(field(v, "transport_model")) == "mixture-averaged" &&
                 str(field(v, "oracle_transport_model")) == "none" &&
                 is_str(oracle_digest) && oracle_digest->str.size() == 64 &&
                 is_arr(field(v, "reaction_equations")) &&
                 v.get("reaction_equations")->arr.size() == 325;
    report("metadata/gri30", md_ok, "53 species / 325 reactions, digests present");

    /* 3. thermo state: real values with expected magnitudes. */
    const char* state_req =
        "{\"cmd\":\"state\",\"T\":1000.0,\"P\":101325.0,"
        "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7}}";
    ok = send_request(h, state_req, v, raw);
    const JVal* yarr = field(v, "Y");
    bool state_ok = ok && is_true(field(v, "ok")) &&
                    near(num(field(v, "T")), 1000.0, 1e-12) &&
                    near(num(field(v, "P")), 101325.0, 1e-12) &&
                    near(num(field(v, "cp_mass")), 1349.751176, 1e-6) &&
                    near(num(field(v, "density")), 0.336517016, 1e-6) &&
                    near(num(field(v, "h_mass")), 578532.5167, 1e-6) &&
                    is_arr(yarr) && yarr->arr.size() == 53;
    report("thermo-state", state_ok, "cp/density/enthalpy from Cantera");

    /* 4. equilibrium HP: real equilibrium solve. */
    const char* eq_req =
        "{\"cmd\":\"equilibrium\",\"T\":1000.0,\"P\":101325.0,"
        "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7},\"property\":\"HP\"}";
    ok = send_request(h, eq_req, v, raw);
    const JVal* eq_x = field(v, "X");
    bool eq_ok = ok && is_true(field(v, "ok")) &&
                 str(field(v, "property")) == "HP" &&
                 num(field(v, "T")) > 2000.0 && num(field(v, "T")) < 3000.0 &&
                 near(num(field(v, "P")), 101325.0, 1e-3) &&
                 eq_x && eq_x->type == JVal::OBJ && eq_x->obj.size() == 53;
    report("equilibrium/HP", eq_ok, "adiabatic flame equilibrium solved");

    /* 5. rates of progress and net production. */
    const char* rop_req =
        "{\"cmd\":\"rop\",\"T\":1000.0,\"P\":101325.0,"
        "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7}}";
    ok = send_request(h, rop_req, v, raw);
    const JVal* fwd = field(v, "fwd");
    const JVal* rev = field(v, "rev");
    const JVal* net = field(v, "net");
    const JVal* omega = field(v, "omega");
    bool rop_ok = ok && is_true(field(v, "ok")) &&
                  is_arr(fwd) && fwd->arr.size() == 325 &&
                  is_arr(rev) && rev->arr.size() == 325 &&
                  is_arr(net) && net->arr.size() == 325 &&
                  is_arr(omega) && omega->arr.size() == 53 &&
                  is_num(field(v, "heat_release_rate"));
    report("rop/production", rop_ok, "325 fwd/rev/net, 53 omega");

    /* 6. transport: real mixture-averaged properties. */
    const char* tr_req =
        "{\"cmd\":\"transport\",\"T\":1000.0,\"P\":101325.0,"
        "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7}}";
    ok = send_request(h, tr_req, v, raw);
    const JVal* diff = field(v, "mix_diff_coeffs");
    bool tr_ok = ok && is_true(field(v, "ok")) &&
                 str(field(v, "transport_model")) == "mixture-averaged" &&
                 near(num(field(v, "viscosity")), 4.1620658e-5, 1e-5) &&
                 near(num(field(v, "thermal_conductivity")), 0.0770836, 1e-5) &&
                 is_arr(diff) && diff->arr.size() == 53;
    report("transport/mix-avg", tr_ok, "viscosity/conductivity/diffusion");

    /* 7. all five reactor/network models actually integrate. */
    for (size_t k = 0; k < sizeof(REACTOR_KINDS) / sizeof(REACTOR_KINDS[0]); ++k) {
        std::string req = std::string("{\"cmd\":\"reactor\",\"kind\":\"") +
                          REACTOR_KINDS[k] +
                          "\",\"T\":1000.0,\"P\":101325.0,"
                          "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7},"
                          "\"steps\":3}";
        ok = send_request(h, req, v, raw);
        const JVal* hist = field(v, "history");
        bool rk_ok = ok && is_true(field(v, "ok")) &&
                     str(field(v, "kind")) == REACTOR_KINDS[k] &&
                     num(field(v, "steps")) == 3 &&
                     is_arr(hist) && hist->arr.size() == 3;
        if (rk_ok && std::strcmp(REACTOR_KINDS[k], "plug-flow") == 0) {
            rk_ok = is_true(field(v, "time_is_independent")) == false &&
                    num(field(v, "distance")) >= 0.0 &&
                    is_num(hist->arr[2].get("distance"));
        } else if (rk_ok) {
            rk_ok = is_true(field(v, "time_is_independent")) &&
                    num(field(v, "time")) > 0.0 &&
                    is_num(hist->arr[2].get("time"));
        }
        if (rk_ok && std::strcmp(REACTOR_KINDS[k], "network") == 0) {
            /* The two connected reactors must hold distinct initial states. */
            double t0 = num(hist->arr[0].get("T_0"));
            double t1 = num(hist->arr[0].get("T_1"));
            rk_ok = std::fabs(t0 - t1) > 50.0;
        }
        std::string label = std::string("reactor/") + REACTOR_KINDS[k];
        report(label.c_str(), rk_ok, "3 real net.step() integrations");
    }

    /* 8. sensitivity: genuine nonzero coefficients from ReactorNet. */
    const char* sens_req =
        "{\"cmd\":\"sensitivity\",\"kind\":\"const-volume\","
        "\"T\":1500.0,\"P\":101325.0,"
        "\"X\":{\"CH4\":0.1,\"O2\":0.2,\"N2\":0.7},"
        "\"steps\":8,\"dt\":0.0001,\"n_sensitivity\":4}";
    ok = send_request(h, sens_req, v, raw);
    const JVal* names = field(v, "sensitivity_names");
    const JVal* shape = field(v, "sensitivity_shape");
    bool sens_ok = ok && is_true(field(v, "ok")) &&
                   num(field(v, "n_sensitivity_params")) >= 2 &&
                   is_arr(names) && names->arr.size() >= 2 &&
                   is_arr(shape) && shape->arr.size() == 2 &&
                   num(field(v, "sensitivity_max_abs")) > 0.0 &&
                   near(num(field(v, "sensitivity_sample")),
                        num(field(v, "sensitivity_get")), 1e-9);
    report("sensitivity/ReactorNet", sens_ok, "nonzero d(state)/d(reaction)");

    /* 9. Jacobian: honestly unsupported, not fabricated. */
    ok = send_request(h, "{\"cmd\":\"jacobian\"}", v, raw);
    bool jac_ok = ok && !is_true(field(v, "ok")) &&
                  str(field(v, "code")) == "UNSUPPORTED";
    report("jacobian/unsupported", jac_ok, "no genuine kinetics Jacobian API");

    /* 10. adversarial cases: real Cantera errors, not silent acceptance. */
    const char* adv_cases[] = {
        "invalid_mechanism", "invalid_composition", "non_finite_state"
    };
    for (size_t k = 0; k < 3; ++k) {
        std::string req = std::string("{\"cmd\":\"adversarial\",\"case\":\"") +
                          adv_cases[k] + "\"}";
        ok = send_request(h, req, v, raw);
        bool adv_ok = ok && !is_true(field(v, "ok")) &&
                      str(field(v, "code")) == "EXPECTED_ERROR";
        std::string label = std::string("adversarial/") + adv_cases[k];
        report(label.c_str(), adv_ok, "genuine Cantera error raised");
    }
    ok = send_request(h, "{\"cmd\":\"adversarial\",\"case\":\"unsupported_reactor\"}",
                      v, raw);
    bool unr_ok = ok && !is_true(field(v, "ok")) &&
                  str(field(v, "code")) == "UNSUPPORTED_REACTOR";
    report("adversarial/unsupported-reactor", unr_ok, "rejected");

    /* 11. clean shutdown. */
    ok = send_request(h, "{\"cmd\":\"shutdown\"}", v, raw);
    bool shut_ok = ok && is_true(field(v, "ok")) && is_true(field(v, "shutdown"));
    report("shutdown", shut_ok, "child exited cleanly");

    /* Evidence: child stderr must be free of deprecation/runtime warnings. */
    std::string child_stderr(pxw_cantera_stderr(h));
    bool quiet = child_stderr.find("Warning") == std::string::npos &&
                 child_stderr.find("Error") == std::string::npos;
    report("stderr/quiet", quiet,
          quiet ? "no Cantera warnings/errors" : child_stderr.c_str());
    pxw_cantera_close(h);

    std::printf("\nchecks=%d failures=%d\n", g_checks, g_failures);

    if (g_failures == 0) {
        std::printf("PHYSX_CANTERA_INTEGRATION_PASS\n");
        return 0;
    }
    std::printf("PHYSX_CANTERA_INTEGRATION_FAIL\n");
    return 1;
}
