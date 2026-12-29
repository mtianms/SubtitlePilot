#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

bin=dist/runtime-win-x64-b5454
vad=ggml-silero-v6.2.0.bin
vad_sha=2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987
runtime_sha=afef0b881c500958921c3f5523b50e59ee2ec9b6f5cbd25b324c51ed308a957a
required=(whisper-cli.exe whisper.dll ggml.dll ggml-base.dll
          ggml-cuda.dll cublas64_12.dll cublasLt64_12.dll cudart64_12.dll
          nvrtc64_120_0.dll nvrtc-builtins64_124.dll)

verify() { printf '%s  %s\n' "$1" "$2" | sha256sum --check --status; }
fetch() {
    curl -fLsS --retry 3 -o "$2" "$1"
    verify "$3" "$2" || { echo "Checksum mismatch: $1" >&2; exit 1; }
}
valid_runtime() {
    local name
    for name in "${required[@]}" ggml-cpu-x64.dll; do [[ -s $1/$name ]] || return 1; done
}

mkdir -p "$bin"
work=$(mktemp -d dist/.setup.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
if ! valid_runtime "$bin" || [[ ! -f $bin/runtime.sha256 || $(<"$bin/runtime.sha256") != "$runtime_sha" ]]; then
    echo 'Downloading Whisper b5454 for Windows x64 (CUDA 12.4)...'
    fetch 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-win-cuda-12.4.0-x64.zip?download=1' \
        "$work/runtime.zip" "$runtime_sha"
    mkdir "$work/bin"
    unzip -jqo "$work/runtime.zip" "${required[@]/#/Release/}" 'Release/ggml-cpu-*.dll' -d "$work/bin"
    valid_runtime "$work/bin" || { echo 'Incomplete Windows runtime.' >&2; exit 1; }
    mv -f -- "$work/bin/"* "$bin/"
    printf '%s\n' "$runtime_sha" > "$work/runtime.sha256"
    mv -fT -- "$work/runtime.sha256" "$bin/runtime.sha256"
fi

if ! verify "$vad_sha" "$bin/$vad" 2>/dev/null; then
    echo 'Downloading Silero speech detector...'
    fetch "https://huggingface.co/ggml-org/whisper-vad/resolve/main/$vad" "$work/$vad" "$vad_sha"
    mv -fT -- "$work/$vad" "$bin/$vad"
fi
echo "Windows x64 runtime: $PWD/$bin"
