# The SMS sender's background round runs on Android's WorkManager (expo-background-task). WorkManager
# builds its small database by reflection, and the release shrinker (R8) removed that constructor:
# the desk app then closed on start with NoSuchMethodException WorkDatabase_Impl.<init>.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class androidx.work.impl.** extends androidx.room.RoomDatabase { *; }
