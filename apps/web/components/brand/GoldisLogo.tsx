import Image from "next/image";

export type GoldisLogoVariant = "login" | "sidebar" | "header";

type GoldisLogoProps = {
  variant: GoldisLogoVariant;
  priority?: boolean;
  className?: string;
};

export function GoldisLogo({ variant, priority = false, className = "" }: GoldisLogoProps) {
  return (
    <span className={`goldis-logo goldis-logo--${variant} ${className}`.trim()}>
      {variant === "login" && (
        <svg aria-hidden="true" width="0" height="0">
          <filter id="goldis-login-logo-transparency" colorInterpolationFilters="sRGB">
            {/* Build an alpha mask from the red channel to remove the dark JPEG background. */}
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0
                      0 0 0 0 0
                      0 0 0 0 0
                      3.2 0 0 0 -.25"
              result="artworkMask"
            />
            <feComposite in="SourceGraphic" in2="artworkMask" operator="in" />
          </filter>
        </svg>
      )}
      <Image
        src="/brand/goldis-logo.jpg"
        alt="AC Goldis Ubezpieczenia"
        width={1019}
        height={1024}
        preload={priority}
        sizes={variant === "login" ? "(max-width: 680px) 156px, (max-width: 950px) 223px, 390px" : variant === "sidebar" ? "230px" : "140px"}
      />
    </span>
  );
}

