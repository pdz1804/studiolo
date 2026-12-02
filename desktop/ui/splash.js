// Splash page logic. A startup failure arrives as ?error=... on this page's own URL, so it is
// read on load and cannot be lost to a page that was still loading when the shell reported it.
const message = document.getElementById("msg");
const error = new URLSearchParams(window.location.search).get("error");

if (error) {
  message.dataset.error = "1";
  message.textContent = error;
} else {
  // Fallback if the server is slow: say something instead of showing "Starting" forever.
  setTimeout(() => {
    message.textContent =
      "Studiolo is taking longer than usual to start. If this continues, close it and check " +
      "the logs in %LOCALAPPDATA%\\studiolo\\logs.";
  }, 20000);
}
