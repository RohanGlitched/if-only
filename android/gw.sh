#!/usr/bin/env bash
# Gradle with caches on I: (C: is nearly full).
export GRADLE_USER_HOME=/i/dev-cache/gradle-home
export ANDROID_USER_HOME=/i/dev-cache/android-user
exec /i/dev-cache/gradle-dists/gradle-8.14.3/bin/gradle --console=plain "$@"
