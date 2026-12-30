# The File Explorer thumbnail handler (thumbnails.cpp), built with MSVC and the Windows SDK's C++/WinRT headers:
#   cmake -S native/windows-thumbnails -B native/windows-thumbnails/out -A x64
#   cmake --build native/windows-thumbnails/out --config Release
# writes native/windows-thumbnails/out/bin/inkwell-thumbnails.dll, which electron-builder puts in the app's resources.
cmake_minimum_required(VERSION 3.20)
project(inkwell_thumbnails LANGUAGES CXX)

if(NOT MSVC)
  message(FATAL_ERROR "The thumbnail handler is built with MSVC on Windows.")
endif()

# The static C runtime: Explorer's COM Surrogate loads the DLL, and Windows does not promise the Visual C++
# runtime DLLs are there.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

add_library(inkwell_thumbnails SHARED thumbnails.cpp thumbnails.def)
set_target_properties(inkwell_thumbnails PROPERTIES
  OUTPUT_NAME inkwell-thumbnails
  CXX_STANDARD 20
  CXX_STANDARD_REQUIRED ON
  # One folder for every configuration (the $<1:...> keeps Visual Studio from adding Release/ or Debug/).
  RUNTIME_OUTPUT_DIRECTORY "$<1:${CMAKE_BINARY_DIR}/bin>")
target_compile_definitions(inkwell_thumbnails PRIVATE NOMINMAX UNICODE _UNICODE)
target_compile_options(inkwell_thumbnails PRIVATE /W4 /permissive- /EHsc /utf-8 /guard:cf)
target_link_options(inkwell_thumbnails PRIVATE /GUARD:CF /DYNAMICBASE /NXCOMPAT)
# windowsapp.lib: the Windows Runtime functions C++/WinRT calls (RoGetActivationFactory and the rest).
target_link_libraries(inkwell_thumbnails PRIVATE windowsapp)
