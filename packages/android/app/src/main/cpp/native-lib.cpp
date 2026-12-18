#include <jni.h>
#include <string>
#include <vector>
#include <cstdlib>
#include <unistd.h>
#include <pthread.h>
#include <android/log.h>
#include "node.h"

namespace {
constexpr const char* kLogTag = "AnyListenNode";

int pfd_stdout[2] = {-1, -1};
int pfd_stderr[2] = {-1, -1};
bool stdio_redirected = false;

struct LogPipeArg {
    int fd;
    int priority;
};

void* logPipeThread(void* rawArg) {
    auto* arg = static_cast<LogPipeArg*>(rawArg);
    int fd = arg->fd;
    int priority = arg->priority;
    delete arg;

    char buf[2048];
    std::string pending;
    ssize_t n;
    while ((n = read(fd, buf, sizeof(buf) - 1)) > 0) {
        buf[n] = '\0';
        pending.append(buf, static_cast<size_t>(n));
        size_t pos;
        while ((pos = pending.find('\n')) != std::string::npos) {
            std::string line = pending.substr(0, pos);
            if (!line.empty()) {
                __android_log_write(priority, kLogTag, line.c_str());
            }
            pending.erase(0, pos + 1);
        }
        if (pending.size() > 4096) {
            __android_log_write(priority, kLogTag, pending.c_str());
            pending.clear();
        }
    }
    if (!pending.empty()) {
        __android_log_write(priority, kLogTag, pending.c_str());
    }
    return nullptr;
}

void redirectStdioToLogcat() {
    if (stdio_redirected) return;
    stdio_redirected = true;

    setvbuf(stdout, nullptr, _IOLBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);

    if (pipe(pfd_stdout) == 0) {
        dup2(pfd_stdout[1], STDOUT_FILENO);
        close(pfd_stdout[1]);
        pthread_t t;
        pthread_create(&t, nullptr, logPipeThread, new LogPipeArg{pfd_stdout[0], ANDROID_LOG_INFO});
        pthread_detach(t);
    }

    if (pipe(pfd_stderr) == 0) {
        dup2(pfd_stderr[1], STDERR_FILENO);
        close(pfd_stderr[1]);
        pthread_t t;
        pthread_create(&t, nullptr, logPipeThread, new LogPipeArg{pfd_stderr[0], ANDROID_LOG_WARN});
        pthread_detach(t);
    }
}
}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_com_anylisten_android_NodeBridge_startNodeWithArguments(
    JNIEnv* env,
    jobject /* this */,
    jobjectArray arguments,
    jobjectArray envKeys,
    jobjectArray envValues
) {
    redirectStdioToLogcat();

    if (envKeys != nullptr && envValues != nullptr) {
        jsize envCount = env->GetArrayLength(envKeys);
        for (jsize i = 0; i < envCount; ++i) {
            auto jKey = static_cast<jstring>(env->GetObjectArrayElement(envKeys, i));
            auto jVal = static_cast<jstring>(env->GetObjectArrayElement(envValues, i));
            if (jKey != nullptr && jVal != nullptr) {
                const char* keyChars = env->GetStringUTFChars(jKey, nullptr);
                const char* valChars = env->GetStringUTFChars(jVal, nullptr);
                if (keyChars && valChars) {
                    setenv(keyChars, valChars, 1);
                }
                if (keyChars) env->ReleaseStringUTFChars(jKey, keyChars);
                if (valChars) env->ReleaseStringUTFChars(jVal, valChars);
            }
            if (jKey) env->DeleteLocalRef(jKey);
            if (jVal) env->DeleteLocalRef(jVal);
        }
    }

    jsize argCount = env->GetArrayLength(arguments);
    std::vector<std::string> argStrings;
    argStrings.reserve(static_cast<size_t>(argCount));
    size_t totalBytes = 0;

    for (jsize i = 0; i < argCount; ++i) {
        auto jArg = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        const char* chars = env->GetStringUTFChars(jArg, nullptr);
        std::string s = chars ? chars : "";
        if (chars) env->ReleaseStringUTFChars(jArg, chars);
        env->DeleteLocalRef(jArg);
        totalBytes += s.size() + 1;
        argStrings.push_back(std::move(s));
    }

    // Node requires argv strings to be stored in a contiguous buffer (uv_setup_args).
    std::vector<char> contiguousBuffer(totalBytes, '\0');
    std::vector<char*> argv(static_cast<size_t>(argCount), nullptr);

    char* cursor = contiguousBuffer.data();
    for (size_t i = 0; i < argStrings.size(); ++i) {
        argv[i] = cursor;
        memcpy(cursor, argStrings[i].c_str(), argStrings[i].size() + 1);
        cursor += argStrings[i].size() + 1;
    }

    __android_log_print(ANDROID_LOG_INFO, kLogTag, "Starting embedded Node.js (%d args)...", static_cast<int>(argCount));
    int result = node::Start(static_cast<int>(argCount), argv.data());
    __android_log_print(ANDROID_LOG_WARN, kLogTag, "Embedded Node.js exited with code %d", result);
    return static_cast<jint>(result);
}
